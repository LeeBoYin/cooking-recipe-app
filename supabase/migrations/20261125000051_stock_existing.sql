-- 買到的放進廚房：廚房已經有的食材，直接更新那一筆（含放哪裡），一個函式、一個交易做完。

-- p_items 每一項：id（購物清單的 ID）、zone。廚房已經有「有」的同一種食材（有 ingredient_id 比 ID；
-- 自訂名稱比 lower(btrim(raw_name)) 且沒有 ingredient_id）就更新那一筆：放哪裡改成這次給的（沒給不動）、
-- 清掉快用完了、加入日期改成廚房的今天；沒有才照 add_pantry_items 的規則新增。
-- p_done 是只從清單拿掉的 ID。兩組都從清單刪掉；任何一筆不在這個廚房的清單上就整批拒絕。
-- 回傳放進廚房的食材。
create or replace function public.stock_shopping_items(p_kitchen uuid, p_items jsonb default '[]', p_done uuid[] default '{}')
returns setof public.pantry_items
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_items jsonb := coalesce(p_items, '[]');
  v_done uuid[] := coalesce(p_done, '{}');
  v_ids uuid[];
  v_found integer;
  v_add jsonb;
  v_item jsonb;
  v_zone text;
  v_today date;
  v_existing uuid;
  v_id uuid;
  v_touched uuid[] := '{}';
begin
  if not private.is_active_user() then
    raise exception 'account_not_active' using errcode = '42501';
  end if;
  if not private.is_kitchen_member(p_kitchen) then
    raise exception 'not_a_kitchen_member' using errcode = '42501';
  end if;
  if jsonb_typeof(v_items) <> 'array' then
    raise exception 'invalid_items' using errcode = '22023';
  end if;
  if jsonb_array_length(v_items) > 100 or cardinality(v_done) > 100
     or jsonb_array_length(v_items) + cardinality(v_done) = 0 then
    raise exception 'invalid_items' using errcode = '22023';
  end if;

  v_ids := array(select (i.item ->> 'id')::uuid from jsonb_array_elements(v_items) as i(item)) || v_done;
  -- 同一項不能出現兩次（兩組之間也是）
  if array_position(v_ids, null) is not null
     or (select count(distinct t.id) from unnest(v_ids) as t(id)) <> cardinality(v_ids) then
    raise exception 'invalid_items' using errcode = '22023';
  end if;

  select count(*) into v_found from (
    select 1 from public.shopping_items
      where id = any (v_ids) and kitchen_id = p_kitchen
      order by id
      for update
  ) as locked;
  if v_found <> cardinality(v_ids) then
    raise exception 'shopping_item_not_found' using errcode = 'P0002';
  end if;

  select (now() at time zone timezone)::date into v_today from public.kitchens where id = p_kitchen;

  -- 先把清單內容讀出來：清掉快用完了時，觸發器會刪掉連著那樣食材、還沒勾的清單項目
  select coalesce(jsonb_agg(jsonb_build_object(
      'raw_name', s.raw_name,
      'ingredient_id', s.ingredient_id,
      'pantry_item_id', s.pantry_item_id,
      'zone', nullif(i.item ->> 'zone', '')) order by i.ord), '[]')
    into v_add
    from jsonb_array_elements(v_items) with ordinality as i(item, ord)
    join public.shopping_items s on s.id = (i.item ->> 'id')::uuid;

  for v_item in select * from jsonb_array_elements(v_add) loop
    v_zone := v_item ->> 'zone';

    -- 自訂名稱可能有好幾筆：先挑清單連著的那一筆，再挑快用完了的、最近加入的
    select id into v_existing from public.pantry_items
      where kitchen_id = p_kitchen and status = 'active'
        and case
          when v_item ->> 'ingredient_id' is not null then ingredient_id = v_item ->> 'ingredient_id'
          else ingredient_id is null and lower(btrim(raw_name)) = lower(btrim(v_item ->> 'raw_name'))
        end
      order by (id = (v_item ->> 'pantry_item_id')::uuid) desc nulls last, running_low desc,
        added_on desc, updated_at desc, id desc
      limit 1
      for update;

    if v_existing is not null then
      update public.pantry_items
        set zone = coalesce(v_zone, zone), running_low = false, added_on = v_today
        where id = v_existing;
      v_id := v_existing;
    else
      select a.id into v_id from public.add_pantry_items(p_kitchen, jsonb_build_array(
        v_item || jsonb_build_object('id', private.uuid_v7()))) as a;
      -- 自訂名稱被食材對應接到已經有的那一筆時，「加入」不會改放哪裡
      update public.pantry_items set zone = v_zone where id = v_id and v_zone is not null and zone <> v_zone;
    end if;
    v_touched := v_touched || v_id;
  end loop;

  delete from public.shopping_items where id = any (v_ids);

  return query select * from public.pantry_items where id = any (v_touched);
end;
$$;
