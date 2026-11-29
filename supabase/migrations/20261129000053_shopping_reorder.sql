-- 購物清單像提醒事項（M1d-8；05 ShoppingItem、16 第三、四節）
-- 多了排序用的 sort_key；成員可以直接改名稱與順序。

---------------------------------------------------------------------------
-- 一、排序
---------------------------------------------------------------------------

alter table public.shopping_items add column sort_key double precision;

-- 既有的照建立時間補值；先停掉寫入觸發器，不改到 updated_at、updated_by
alter table public.shopping_items disable trigger shopping_before_write;
update public.shopping_items s set sort_key = r.n
  from (
    select id, row_number() over (partition by kitchen_id order by created_at, id) as n
    from public.shopping_items
  ) as r
  where r.id = s.id;
alter table public.shopping_items enable trigger shopping_before_write;

alter table public.shopping_items alter column sort_key set not null;
-- 擋掉 NaN 與無限大，不然「最大值＋1」會壞掉
alter table public.shopping_items add constraint shopping_items_sort_key_check
  check (sort_key > '-Infinity' and sort_key < 'Infinity');

---------------------------------------------------------------------------
-- 二、寫入觸發器
---------------------------------------------------------------------------

-- 新增沒給順序的排在最後（新增只經 SECURITY DEFINER 函式與觸發器，這裡看得到整個廚房）。
-- 改名：去掉頭尾空白，唯一索引才擋得到同名；改成別樣東西時，和原本那樣食材脫鉤。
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
      new.source := 'manual';
      new.pantry_item_id := null;
    end if;
  end if;
  return new;
end;
$$;

grant update (sort_key, raw_name, ingredient_id) on public.shopping_items to authenticated;

---------------------------------------------------------------------------
-- 三、add_shopping_items：可以把刪掉的一項原樣加回來（復原）
---------------------------------------------------------------------------

-- 一次加入購物清單。p_items 每一項：id（必填，UUID v7）、raw_name（必填）、ingredient_id、note；
-- 復原刪掉的項目時另外給 sort_key、checked、source、pantry_item_id（食材要還在這個廚房）。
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
  v_source text;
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
    v_source := case when v_item ->> 'source' = 'running_low' then 'running_low' else 'manual' end;
    v_pantry_item_id := (
      select id from public.pantry_items
        where id = (v_item ->> 'pantry_item_id')::uuid and kitchen_id = p_kitchen and status = 'active'
    );

    if v_ingredient_id is not null then
      insert into public.shopping_items as s
          (id, kitchen_id, created_by, ingredient_id, raw_name, note, sort_key, checked, source, pantry_item_id)
        values (v_id, p_kitchen, v_user, v_ingredient_id, v_name, v_note, v_sort_key, v_checked, v_source, v_pantry_item_id)
        on conflict (kitchen_id, ingredient_id) where ingredient_id is not null
        do update set note = coalesce(excluded.note, s.note)
        returning * into v_row;
    else
      insert into public.shopping_items as s
          (id, kitchen_id, created_by, raw_name, note, sort_key, checked, source, pantry_item_id)
        values (v_id, p_kitchen, v_user, v_name, v_note, v_sort_key, v_checked, v_source, v_pantry_item_id)
        on conflict (kitchen_id, lower(raw_name)) where ingredient_id is null
        do update set note = coalesce(excluded.note, s.note)
        returning * into v_row;
    end if;

    return next v_row;
  end loop;
end;
$$;
