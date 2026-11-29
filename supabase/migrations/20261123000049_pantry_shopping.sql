-- 食材改版與購物清單（M1c-P1；05 PantryItem、ShoppingItem，16 第三、四、五、七節）
-- 食材多了「快用完了」、期限只剩一種；新增購物清單，以及一次套用多筆變更的函式。

---------------------------------------------------------------------------
-- 一、食材：快用完了、拿掉日期類型
---------------------------------------------------------------------------

-- cascade：一併拿掉「沒有期限就不能有日期類型」那條跨欄位的檢查
alter table public.pantry_items drop column date_type cascade;
alter table public.pantry_items add column running_low boolean not null default false;

update public.pantry_items set alert_tier = null, alert_on = null where alert_tier = 'past_best';
alter table public.pantry_items drop constraint pantry_items_alert_tier_check;
alter table public.pantry_items add constraint pantry_items_alert_tier_check
  check (alert_tier in ('soon', 'expiring', 'expired'));

grant update (running_low) on public.pantry_items to authenticated;

create or replace function private.pantry_before_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_timezone text;
begin
  new.updated_by := (select auth.uid());
  if tg_op = 'UPDATE' then
    new.created_at := old.created_at;
    new.updated_at := now();
  end if;

  if new.expires_at is null then
    new.expiry_set_on := null;
  end if;

  if new.expires_at is not null and (tg_op = 'INSERT' or new.expires_at is distinct from old.expires_at) then
    select timezone into v_timezone from public.kitchens where id = new.kitchen_id;
    new.expiry_set_on := (now() at time zone coalesce(v_timezone, 'UTC'))::date;
  end if;

  if tg_op = 'UPDATE' and new.expires_at is distinct from old.expires_at then
    new.alert_tier := null;
    new.alert_on := null;
  end if;
  return new;
end;
$$;

-- 一次加入多樣食材。p_items 是 JSON 陣列，每一項：
--   id（必填，手機產生的 UUID v7）、raw_name（必填）、ingredient_id、zone、want_to_use_soon、running_low、
--   expires_at（YYYY-MM-DD）、note。
-- 已經有的食材（同廚房、同 ingredient_id、狀態為 active）只更新加入日期、保留較早的期限，
-- 「快用完了」照這次送來的值（沒給就是清掉）；沒有的新增。
-- zone 沒給時：這個廚房最近一筆同一種食材的放哪裡 → 字典的預設 → pantry。
-- 同一個 id 重送（網路重試）不會重複新增。回傳實際寫入的每一筆。
create or replace function public.add_pantry_items(p_kitchen_id uuid, p_items jsonb)
returns setof public.pantry_items
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_item jsonb;
  v_id uuid;
  v_ingredient_id text;
  v_zone text;
  v_timezone text;
  v_today date;
  v_user uuid := (select auth.uid());
  v_row public.pantry_items;
begin
  if not private.is_active_user() then
    raise exception 'account_not_active' using errcode = '42501';
  end if;
  if not private.is_kitchen_member(p_kitchen_id) then
    raise exception 'not_a_kitchen_member' using errcode = '42501';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 100 then
    raise exception 'invalid_items' using errcode = '22023';
  end if;

  select timezone into v_timezone from public.kitchens where id = p_kitchen_id;
  v_today := (now() at time zone v_timezone)::date;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_id := (v_item ->> 'id')::uuid;
    if v_id is null then
      raise exception 'invalid_items' using errcode = '22023';
    end if;

    -- 同一個 id 已經寫入過（重送）：原樣回傳
    select * into v_row from public.pantry_items where id = v_id and kitchen_id = p_kitchen_id;
    if found then
      return next v_row;
      continue;
    end if;

    -- 食材對應的順序：使用者自己的對應 → 手機送來的 ingredient_id（比對字典的結果）→ 全站對應 → 保留原文並排進背景任務
    v_ingredient_id := coalesce(
      private.user_ingredient_mapping(v_user, v_item ->> 'raw_name'),
      nullif(v_item ->> 'ingredient_id', '')
    );
    if v_ingredient_id is null and v_item ->> 'raw_name' is not null then
      v_ingredient_id := private.global_ingredient_mapping(v_item ->> 'raw_name');
      if v_ingredient_id is null then
        perform private.enqueue_normalization(v_user, v_item ->> 'raw_name');
      end if;
    end if;

    v_zone := nullif(v_item ->> 'zone', '');
    if v_zone is null and v_ingredient_id is not null then
      -- 含 30 天內移除、還沒清掉的
      select zone into v_zone from public.pantry_items
        where kitchen_id = p_kitchen_id and ingredient_id = v_ingredient_id
        order by added_on desc, updated_at desc, id desc
        limit 1;
      if v_zone is null then
        select default_storage into v_zone from public.dict_ingredients where id = v_ingredient_id;
      end if;
    end if;
    v_zone := coalesce(v_zone, 'pantry');

    insert into public.pantry_items as p (
      id, kitchen_id, created_by, ingredient_id, raw_name, zone, added_on,
      want_to_use_soon, running_low, expires_at, note
    ) values (
      v_id, p_kitchen_id, v_user, v_ingredient_id, v_item ->> 'raw_name', v_zone, v_today,
      coalesce((v_item ->> 'want_to_use_soon')::boolean, false),
      coalesce((v_item ->> 'running_low')::boolean, false),
      (v_item ->> 'expires_at')::date, v_item ->> 'note'
    )
    on conflict (kitchen_id, ingredient_id) where status = 'active' and ingredient_id is not null
    do update set
      added_on = excluded.added_on,
      running_low = excluded.running_low,
      expires_at = case
        when excluded.expires_at is not null and (p.expires_at is null or excluded.expires_at < p.expires_at)
          then excluded.expires_at else p.expires_at end
    returning * into v_row;

    return next v_row;
  end loop;
end;
$$;

-- 復原最近移除的食材。如果同一種食材已經又被加回來，就併進現有那一筆
-- （保留較早的加入日期與較早的期限），被復原的那一筆維持移除。回傳現在「有」的那一筆。
create or replace function public.restore_pantry_item(p_id uuid)
returns public.pantry_items
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.pantry_items;
  v_active public.pantry_items;
begin
  if not private.is_active_user() then
    raise exception 'account_not_active' using errcode = '42501';
  end if;
  select * into v_row from public.pantry_items where id = p_id;
  if not found or not private.is_kitchen_member(v_row.kitchen_id) then
    raise exception 'pantry_item_not_found' using errcode = 'P0002';
  end if;
  if v_row.status = 'active' then
    return v_row;
  end if;

  if v_row.ingredient_id is not null then
    select * into v_active from public.pantry_items
      where kitchen_id = v_row.kitchen_id and ingredient_id = v_row.ingredient_id and status = 'active';
    if found then
      update public.pantry_items set
        added_on = least(added_on, v_row.added_on),
        expires_at = case
          when v_row.expires_at is not null and (expires_at is null or v_row.expires_at < expires_at)
            then v_row.expires_at else expires_at end
        where id = v_active.id
        returning * into v_active;
      return v_active;
    end if;
  end if;

  update public.pantry_items
    set status = 'active', removed_at = null, removed_by = null, removed_with_recipe_id = null
    where id = p_id
    returning * into v_row;
  return v_row;
end;
$$;

---------------------------------------------------------------------------
-- 二、購物清單
---------------------------------------------------------------------------

create table public.shopping_items (
  id uuid primary key check (private.is_uuid_v7(id)),
  kitchen_id uuid not null references public.kitchens (id) on delete cascade,
  created_by uuid references auth.users (id) on delete set null,
  updated_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- 對應到字典；對應不到或不是食材（例：衛生紙）時為空
  ingredient_id text references public.dict_ingredients (id) on delete restrict,
  raw_name text not null check (char_length(btrim(raw_name)) between 1 and 60),
  note text check (char_length(note) <= 100),
  -- 自己加的，或因為食材標了「快用完了」由觸發器加的
  source text not null default 'manual' check (source in ('manual', 'running_low')),
  -- 連到哪一樣食材；食材移除後設為空，這一項留著
  pantry_item_id uuid references public.pantry_items (id) on delete set null,
  checked boolean not null default false
);

-- 同一種東西只有一項
create unique index shopping_items_one_ingredient
  on public.shopping_items (kitchen_id, ingredient_id)
  where ingredient_id is not null;
create unique index shopping_items_one_name
  on public.shopping_items (kitchen_id, lower(raw_name))
  where ingredient_id is null;
create index shopping_items_kitchen on public.shopping_items (kitchen_id);
create index shopping_items_pantry_item on public.shopping_items (pantry_item_id)
  where pantry_item_id is not null;

create function private.shopping_before_write()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_by := (select auth.uid());
  if tg_op = 'UPDATE' then
    new.created_at := old.created_at;
    new.updated_at := now();
  end if;
  return new;
end;
$$;

create trigger shopping_before_write before insert or update on public.shopping_items
  for each row execute function private.shopping_before_write();

alter table public.shopping_items enable row level security;

-- 成員讀、改備註與勾選、刪除；新增只經資料庫函式與下面的觸發器
revoke all on public.shopping_items from anon, authenticated;
grant select, delete on public.shopping_items to authenticated;
grant update (note, checked) on public.shopping_items to authenticated;

create policy "成員可以讀購物清單" on public.shopping_items
  for select to authenticated
  using (private.is_kitchen_member(kitchen_id));
create policy "成員可以改購物清單" on public.shopping_items
  for update to authenticated
  using (private.is_kitchen_member(kitchen_id))
  with check (private.is_kitchen_member(kitchen_id) and private.is_active_user());
create policy "成員可以刪購物清單" on public.shopping_items
  for delete to authenticated
  using (private.is_kitchen_member(kitchen_id) and private.is_active_user());

alter publication supabase_realtime add table public.shopping_items;

---------------------------------------------------------------------------
-- 三、「快用完了」與購物清單連動
---------------------------------------------------------------------------

-- SECURITY DEFINER：成員直接改 running_low，但沒有新增購物清單的權限
create function private.pantry_sync_shopping()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_was_low boolean := false;
begin
  if tg_op = 'UPDATE' then
    v_was_low := old.running_low;
  end if;

  if new.status = 'removed' then
    update public.shopping_items set pantry_item_id = null where pantry_item_id = new.id;
  elsif new.running_low and not v_was_low then
    -- 清單上已經有同一種的就把那一項連過來
    if new.ingredient_id is not null then
      insert into public.shopping_items (id, kitchen_id, created_by, ingredient_id, raw_name, source, pantry_item_id)
        values (private.uuid_v7(), new.kitchen_id, (select auth.uid()), new.ingredient_id, btrim(new.raw_name), 'running_low', new.id)
        on conflict (kitchen_id, ingredient_id) where ingredient_id is not null
        do update set pantry_item_id = excluded.pantry_item_id;
    else
      insert into public.shopping_items (id, kitchen_id, created_by, raw_name, source, pantry_item_id)
        values (private.uuid_v7(), new.kitchen_id, (select auth.uid()), btrim(new.raw_name), 'running_low', new.id)
        on conflict (kitchen_id, lower(raw_name)) where ingredient_id is null
        do update set pantry_item_id = excluded.pantry_item_id;
    end if;
  elsif v_was_low and not new.running_low then
    delete from public.shopping_items
      where pantry_item_id = new.id and source = 'running_low' and not checked;
  end if;
  return null;
end;
$$;

create trigger pantry_sync_shopping after insert or update of running_low, status on public.pantry_items
  for each row execute function private.pantry_sync_shopping();

---------------------------------------------------------------------------
-- 四、資料庫函式
---------------------------------------------------------------------------

-- 一次加入購物清單。p_items 每一項：id（必填，UUID v7）、raw_name（必填）、ingredient_id、note。
-- 同一種已經在清單上的不重複加（備註有給就更新）。回傳清單上對應的每一筆。
create function public.add_shopping_items(p_kitchen uuid, p_items jsonb)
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

    if v_ingredient_id is not null then
      insert into public.shopping_items as s (id, kitchen_id, created_by, ingredient_id, raw_name, note)
        values (v_id, p_kitchen, v_user, v_ingredient_id, v_name, v_note)
        on conflict (kitchen_id, ingredient_id) where ingredient_id is not null
        do update set note = coalesce(excluded.note, s.note)
        returning * into v_row;
    else
      insert into public.shopping_items as s (id, kitchen_id, created_by, raw_name, note)
        values (v_id, p_kitchen, v_user, v_name, v_note)
        on conflict (kitchen_id, lower(raw_name)) where ingredient_id is null
        do update set note = coalesce(excluded.note, s.note)
        returning * into v_row;
    end if;

    return next v_row;
  end loop;
end;
$$;

-- 一次套用多筆食材與購物清單的變更（用說的整理卡、新增食材頁）。每組最多 100 樣，至少要有一樣。
--   p_add：同 add_pantry_items 的格式
--   p_update：id 加上要改的 zone、want_to_use_soon、running_low、expires_at（null 是清掉）、still_there_asked_on
--   p_remove：食材 ID
--   p_shopping：同 add_shopping_items 的格式
-- 修改與移除的食材都要屬於這個廚房、狀態是「有」，任何一筆不符就整批拒絕。
-- 順序：修改 → 移除 → 新增 → 購物清單。回傳新增、修改、移除到的食材。
create function public.apply_pantry_changes(
  p_kitchen uuid,
  p_add jsonb default '[]',
  p_update jsonb default '[]',
  p_remove uuid[] default '{}',
  p_shopping jsonb default '[]'
)
returns setof public.pantry_items
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_add jsonb := coalesce(p_add, '[]');
  v_update jsonb := coalesce(p_update, '[]');
  v_remove uuid[] := coalesce(p_remove, '{}');
  v_shopping jsonb := coalesce(p_shopping, '[]');
  v_item jsonb;
  v_targets uuid[];
  v_found integer;
  v_touched uuid[] := '{}';
begin
  if not private.is_active_user() then
    raise exception 'account_not_active' using errcode = '42501';
  end if;
  if not private.is_kitchen_member(p_kitchen) then
    raise exception 'not_a_kitchen_member' using errcode = '42501';
  end if;
  if jsonb_typeof(v_add) <> 'array' or jsonb_typeof(v_update) <> 'array' or jsonb_typeof(v_shopping) <> 'array' then
    raise exception 'invalid_items' using errcode = '22023';
  end if;
  if jsonb_array_length(v_add) > 100 or jsonb_array_length(v_update) > 100
     or cardinality(v_remove) > 100 or jsonb_array_length(v_shopping) > 100
     or jsonb_array_length(v_add) + jsonb_array_length(v_update) + cardinality(v_remove) + jsonb_array_length(v_shopping) = 0 then
    raise exception 'invalid_items' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(v_update) as u(item)
    where jsonb_typeof(u.item) <> 'object' or u.item ->> 'id' is null
      or u.item - array['id', 'zone', 'want_to_use_soon', 'running_low', 'expires_at', 'still_there_asked_on'] <> '{}'
  ) then
    raise exception 'invalid_items' using errcode = '22023';
  end if;

  -- 先鎖住並確認要改、要移除的每一樣
  select coalesce(array_agg(distinct t.id), '{}') into v_targets
    from (
      select (u.item ->> 'id')::uuid as id from jsonb_array_elements(v_update) as u(item)
      union all
      select r.id from unnest(v_remove) as r(id)
    ) as t;
  select count(*) into v_found from (
    select 1 from public.pantry_items
      where id = any (v_targets) and kitchen_id = p_kitchen and status = 'active'
      order by id
      for update
  ) as locked;
  if v_found <> cardinality(v_targets) or array_position(v_targets, null) is not null then
    raise exception 'pantry_item_not_found' using errcode = 'P0002';
  end if;

  for v_item in select * from jsonb_array_elements(v_update) loop
    update public.pantry_items set
      zone = case when v_item ? 'zone' then v_item ->> 'zone' else zone end,
      want_to_use_soon = case when v_item ? 'want_to_use_soon' then (v_item ->> 'want_to_use_soon')::boolean else want_to_use_soon end,
      running_low = case when v_item ? 'running_low' then (v_item ->> 'running_low')::boolean else running_low end,
      expires_at = case when v_item ? 'expires_at' then (v_item ->> 'expires_at')::date else expires_at end,
      still_there_asked_on = case when v_item ? 'still_there_asked_on'
        then (v_item ->> 'still_there_asked_on')::date else still_there_asked_on end
      where id = (v_item ->> 'id')::uuid;
  end loop;

  update public.pantry_items
    set status = 'removed', removed_at = now(), removed_by = (select auth.uid())
    where id = any (v_remove);

  v_touched := v_targets;
  if jsonb_array_length(v_add) > 0 then
    v_touched := v_touched || array(select a.id from public.add_pantry_items(p_kitchen, v_add) as a);
  end if;
  if jsonb_array_length(v_shopping) > 0 then
    perform public.add_shopping_items(p_kitchen, v_shopping);
  end if;

  return query select * from public.pantry_items where id = any (v_touched);
end;
$$;

-- 買到的放進廚房。p_items 每一項：id（購物清單的 ID）、zone（沒給就照 add_pantry_items 的預設）；
-- p_done 是只從清單拿掉的 ID。兩組都從清單刪掉；任何一筆不在這個廚房的清單上就整批拒絕。
-- 回傳放進廚房的食材。
create function public.stock_shopping_items(p_kitchen uuid, p_items jsonb default '[]', p_done uuid[] default '{}')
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

  if jsonb_array_length(v_items) > 0 then
    select jsonb_agg(jsonb_build_object(
        'id', private.uuid_v7(),
        'raw_name', s.raw_name,
        'ingredient_id', s.ingredient_id,
        'zone', i.item ->> 'zone') order by i.ord)
      into v_add
      from jsonb_array_elements(v_items) with ordinality as i(item, ord)
      join public.shopping_items s on s.id = (i.item ->> 'id')::uuid;
    v_touched := array(select a.id from public.add_pantry_items(p_kitchen, v_add) as a);
  end if;

  delete from public.shopping_items where id = any (v_ids);

  return query select * from public.pantry_items where id = any (v_touched);
end;
$$;

revoke execute on function public.add_shopping_items(uuid, jsonb) from public, anon;
revoke execute on function public.apply_pantry_changes(uuid, jsonb, jsonb, uuid[], jsonb) from public, anon;
revoke execute on function public.stock_shopping_items(uuid, jsonb, uuid[]) from public, anon;
grant execute on function public.add_shopping_items(uuid, jsonb) to authenticated;
grant execute on function public.apply_pantry_changes(uuid, jsonb, jsonb, uuid[], jsonb) to authenticated;
grant execute on function public.stock_shopping_items(uuid, jsonb, uuid[]) to authenticated;

---------------------------------------------------------------------------
-- 五、產品事件白名單（和 packages/core/src/track/events.ts 一致，有測試比對）
---------------------------------------------------------------------------

create or replace function private.product_event_names()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array[
    'app.open', 'screen.view',
    'record.start', 'record.publish', 'record.abandon', 'record.draft_saved', 'record.draft_published',
    'record.dictation_used', 'record.ai_filled', 'record.chef_note',
    'recipe.revision_restored', 'recipe.refine_by_voice', 'import.finished',
    'chat.start', 'chat.message_sent',
    'suggestion.shown', 'suggestion.opened', 'suggestion.bookmarked', 'suggestion.recorded',
    'pantry.filter', 'pantry.voice', 'pantry.voice_apply',
    'shopping.add', 'shopping.stock', 'shopping.copied',
    'onboarding.step', 'taste.answered', 'settings.changed', 'error'
  ]
$$;
