-- 食材一次選好幾樣（M1d-9；05 ShoppingItem、16 第三、四、五節）
-- 標「快用完了」不再自動加進購物清單，shopping_items 拿掉 source；加批次復原 restore_pantry_items。

---------------------------------------------------------------------------
-- 一、食材移除時只拿掉連結
---------------------------------------------------------------------------

drop trigger pantry_sync_shopping on public.pantry_items;

-- SECURITY DEFINER：成員沒有改 pantry_item_id 的權限
create or replace function private.pantry_sync_shopping()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'removed' then
    update public.shopping_items set pantry_item_id = null where pantry_item_id = new.id;
  end if;
  return null;
end;
$$;

create trigger pantry_sync_shopping after update of status on public.pantry_items
  for each row execute function private.pantry_sync_shopping();

---------------------------------------------------------------------------
-- 二、shopping_items 拿掉 source
---------------------------------------------------------------------------

-- 改名：去掉頭尾空白，唯一索引才擋得到同名；改成別樣東西時，和原本那樣食材脫鉤。
-- 新增沒給順序的排在最後（新增只經 SECURITY DEFINER 函式，這裡看得到整個廚房）。
create or replace function private.shopping_before_write()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_by := (select auth.uid());
  new.raw_name := btrim(new.raw_name);
  if tg_op = 'INSERT' then
    if new.sort_key is null then
      select coalesce(max(sort_key), 0) + 1 into new.sort_key
        from public.shopping_items where kitchen_id = new.kitchen_id;
    end if;
  else
    new.created_at := old.created_at;
    new.updated_at := now();
    if new.ingredient_id is distinct from old.ingredient_id
       or (new.ingredient_id is null and lower(new.raw_name) <> lower(old.raw_name)) then
      new.pantry_item_id := null;
    end if;
  end if;
  return new;
end;
$$;

alter table public.shopping_items drop column source;

-- 一次加入購物清單。p_items 每一項：id（必填，UUID v7）、raw_name（必填）、ingredient_id、note、
-- pantry_item_id（食材要還在這個廚房）；復原刪掉的項目時另外給 sort_key、checked。
-- 沒給 sort_key 就排在最後。同一種已經在清單上的不重複加（備註有給就更新）。回傳清單上對應的每一筆。
create or replace function public.add_shopping_items(p_kitchen uuid, p_items jsonb)
returns setof public.shopping_items
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_item jsonb;
  v_id uuid;
  v_name text;
  v_note text;
  v_ingredient_id text;
  v_sort_key double precision;
  v_checked boolean;
  v_pantry_item_id uuid;
  v_user uuid := (select auth.uid());
  v_row public.shopping_items;
begin
  if not private.is_active_user() then
    raise exception 'account_not_active' using errcode = '42501';
  end if;
  if not private.is_kitchen_member(p_kitchen) then
    raise exception 'not_a_kitchen_member' using errcode = '42501';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 100 then
    raise exception 'invalid_items' using errcode = '22023';
  end if;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_id := (v_item ->> 'id')::uuid;
    if v_id is null then
      raise exception 'invalid_items' using errcode = '22023';
    end if;

    select * into v_row from public.shopping_items where id = v_id and kitchen_id = p_kitchen;
    if found then
      return next v_row;
      continue;
    end if;

    v_name := btrim(v_item ->> 'raw_name');
    v_note := nullif(btrim(v_item ->> 'note'), '');
    -- 對應字典的順序和食材一樣，但對不到不排背景任務（可能不是食材）
    v_ingredient_id := coalesce(
      private.user_ingredient_mapping(v_user, v_name),
      nullif(v_item ->> 'ingredient_id', ''),
      private.global_ingredient_mapping(v_name)
    );
    v_sort_key := (v_item ->> 'sort_key')::double precision;
    v_checked := coalesce((v_item ->> 'checked')::boolean, false);
    v_pantry_item_id := (
      select id from public.pantry_items
        where id = (v_item ->> 'pantry_item_id')::uuid and kitchen_id = p_kitchen and status = 'active'
    );

    if v_ingredient_id is not null then
      insert into public.shopping_items as s
          (id, kitchen_id, created_by, ingredient_id, raw_name, note, sort_key, checked, pantry_item_id)
        values (v_id, p_kitchen, v_user, v_ingredient_id, v_name, v_note, v_sort_key, v_checked, v_pantry_item_id)
        on conflict (kitchen_id, ingredient_id) where ingredient_id is not null
        do update set note = coalesce(excluded.note, s.note)
        returning * into v_row;
    else
      insert into public.shopping_items as s
          (id, kitchen_id, created_by, raw_name, note, sort_key, checked, pantry_item_id)
        values (v_id, p_kitchen, v_user, v_name, v_note, v_sort_key, v_checked, v_pantry_item_id)
        on conflict (kitchen_id, lower(raw_name)) where ingredient_id is null
        do update set note = coalesce(excluded.note, s.note)
        returning * into v_row;
    end if;

    return next v_row;
  end loop;
end;
$$;

---------------------------------------------------------------------------
-- 三、一次復原好幾樣
---------------------------------------------------------------------------

-- 每一樣的規則和 restore_pantry_item 一樣（含併進已經加回來的那一筆）；任何一樣不行就全部不做。
-- 最多 100 樣。回傳現在「有」的那幾筆。
create function public.restore_pantry_items(p_ids uuid[])
returns setof public.pantry_items
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_touched uuid[] := '{}';
begin
  if not private.is_active_user() then
    raise exception 'account_not_active' using errcode = '42501';
  end if;
  if p_ids is null or cardinality(p_ids) not between 1 and 100 or array_position(p_ids, null) is not null then
    raise exception 'invalid_items' using errcode = '22023';
  end if;

  -- 固定順序，兩個人同時復原不會互相卡住
  for v_id in select distinct t.id from unnest(p_ids) as t(id) order by t.id loop
    v_touched := v_touched || (public.restore_pantry_item(v_id)).id;
  end loop;

  return query select * from public.pantry_items where id = any (v_touched);
end;
$$;

revoke all on function public.restore_pantry_items(uuid[]) from public, anon;
grant execute on function public.restore_pantry_items(uuid[]) to authenticated;
