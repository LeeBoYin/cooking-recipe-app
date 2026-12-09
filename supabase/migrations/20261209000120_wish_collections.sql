-- 2-36 想做的清單：自己建的清單把想做分組（像播放清單），一則想做可以放進好幾個清單，只有本人讀寫。
-- 1. wish_collections、wish_collection_items 與 RLS（只有本人；寫入一律經函式）
-- 2. text_limits 多 wish_collection_name（20）
-- 3. 建立、改名、刪除、復原、加進與拿掉、讀清單（封面與數量）
-- 4. add_wish 多選填的 p_collection_ids（放在最後面，舊版 App 照常能存）
-- 5. 每日維護清掉到期的清單；產品事件 wish_collection.*
-- 只加資料表、加函式、放寬參數，不動現有資料。

---------------------------------------------------------------------------
-- 1. 資料表
---------------------------------------------------------------------------

create table public.wish_collections (
  id uuid primary key check (private.is_uuid_v7(id)),
  user_id uuid not null references auth.users (id) on delete cascade,
  -- 存去掉前後空白的名稱；同一人沒刪除的清單不能同名
  name text not null check (name <> '' and name = btrim(name)),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- 只為了刪除後提示上的「復原」，不進最近刪除；保留期限到了由每日維護真正刪除
  deleted_at timestamptz
);

create unique index wish_collections_name on public.wish_collections (user_id, btrim(name)) where deleted_at is null;
create index wish_collections_user on public.wish_collections (user_id, created_at) where deleted_at is null;
create index wish_collections_deleted on public.wish_collections (deleted_at) where deleted_at is not null;

create table public.wish_collection_items (
  collection_id uuid not null references public.wish_collections (id) on delete cascade,
  wish_id uuid not null references public.wishes (id) on delete cascade,
  -- 清單與想做的主人（兩邊一定是同一個人，觸發器檢查），RLS 用
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (collection_id, wish_id)
);

create index wish_collection_items_wish on public.wish_collection_items (wish_id);
create index wish_collection_items_user on public.wish_collection_items (user_id);

create function private.wish_collections_before_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.assert_text_limit('wish_collection_name', new.name);
  return new;
end;
$$;

create trigger wish_collections_before_write before insert or update on public.wish_collections
  for each row execute function private.wish_collections_before_write();
create trigger set_timestamps before update on public.wish_collections
  for each row execute function private.set_timestamps();

-- 清單與想做的主人都要是這一列的 user_id
create function private.wish_collection_items_before_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.wish_collections c where c.id = new.collection_id and c.user_id = new.user_id)
     or not exists (select 1 from public.wishes w where w.id = new.wish_id and w.user_id = new.user_id) then
    raise exception 'wish_collection_owner_mismatch' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger wish_collection_items_before_insert before insert on public.wish_collection_items
  for each row execute function private.wish_collection_items_before_insert();

alter table public.wish_collections enable row level security;
alter table public.wish_collection_items enable row level security;

-- 雲端的 service_role 對資料表沒有預設權限；本機先收回，兩邊一樣。寫入一律經 SECURITY DEFINER 函式
revoke all on public.wish_collections, public.wish_collection_items from anon, authenticated, service_role;
grant select on public.wish_collections, public.wish_collection_items to authenticated;

create policy "本人讀自己的清單" on public.wish_collections for select to authenticated
  using (user_id = (select auth.uid()));
create policy "本人讀自己清單裡的想做" on public.wish_collection_items for select to authenticated
  using (user_id = (select auth.uid()));

---------------------------------------------------------------------------
-- 2. 字數上限
---------------------------------------------------------------------------

alter table public.app_config drop constraint app_config_text_limits_check;
update public.app_config set text_limits = text_limits || '{"wish_collection_name": 20}';
alter table public.app_config
  alter column text_limits set default
    '{"title": 40, "subtitle": 20, "body": 3000, "wish_note": 500, "wish_share_text": 500, "wish_collection_name": 20, "comment": 500, "bio": 100, "version_label": 20, "photo_caption": 20}';
alter table public.app_config
  add constraint app_config_text_limits_check check (extensions.jsonb_matches_schema(
    '{
      "type": "object",
      "required": ["title", "subtitle", "body", "wish_note", "wish_share_text", "wish_collection_name", "comment", "bio", "version_label", "photo_caption"],
      "additionalProperties": { "type": "integer", "minimum": 1 }
    }',
    text_limits
  ));

---------------------------------------------------------------------------
-- 3. 函式
---------------------------------------------------------------------------

-- 名稱：去掉前後空白，不能是空的（太長由觸發器回 22001）
create function private.clean_wish_collection_name(p_name text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_name text := btrim(coalesce(p_name, ''));
begin
  if v_name = '' then
    raise exception 'invalid_argument: name' using errcode = '22023';
  end if;
  return v_name;
end;
$$;

-- 建立清單。新增重送（ID 已經是自己的）直接回傳
create function public.create_wish_collection(p_id uuid, p_name text)
returns public.wish_collections
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
  v_row public.wish_collections;
  v_name text := private.clean_wish_collection_name(p_name);
begin
  select * into v_row from public.wish_collections c where c.id = p_id;
  if found then
    if v_row.user_id <> v_user then
      raise exception 'wish_collection_id_taken' using errcode = '23505';
    end if;
    return v_row;
  end if;
  begin
    insert into public.wish_collections (id, user_id, name) values (p_id, v_user, v_name)
      returning * into v_row;
  exception when unique_violation then
    raise exception 'collection_name_taken' using errcode = '23505';
  end;
  return v_row;
end;
$$;

-- 改名
create function public.rename_wish_collection(p_id uuid, p_name text)
returns public.wish_collections
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
  v_row public.wish_collections;
  v_name text := private.clean_wish_collection_name(p_name);
begin
  begin
    update public.wish_collections c set name = v_name
      where c.id = p_id and c.user_id = v_user and c.deleted_at is null
      returning * into v_row;
  exception when unique_violation then
    raise exception 'collection_name_taken' using errcode = '23505';
  end;
  if not found then
    raise exception 'collection_not_found' using errcode = 'P0002';
  end if;
  return v_row;
end;
$$;

-- 刪除（軟刪除，只為了提示上的復原）；裡面的想做不受影響
create function public.delete_wish_collection(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
begin
  update public.wish_collections c set deleted_at = coalesce(c.deleted_at, now())
    where c.id = p_id and c.user_id = v_user;
  if not found then
    raise exception 'collection_not_found' using errcode = 'P0002';
  end if;
end;
$$;

-- 復原：保留期限內才能復原；已經有同名的清單時不能復原
create function public.restore_wish_collection(p_id uuid)
returns public.wish_collections
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
  v_row public.wish_collections;
begin
  select * into v_row from public.wish_collections c where c.id = p_id and c.user_id = v_user for update;
  if not found then
    raise exception 'collection_not_found' using errcode = 'P0002';
  end if;
  if v_row.deleted_at is null then
    return v_row;
  end if;
  if v_row.deleted_at < now() - make_interval(days => (select a.soft_delete_retention_days from public.app_config a)) then
    raise exception 'collection_not_restorable' using errcode = '23514';
  end if;
  begin
    update public.wish_collections c set deleted_at = null where c.id = p_id returning * into v_row;
  exception when unique_violation then
    raise exception 'collection_name_taken' using errcode = '23505';
  end;
  return v_row;
end;
$$;

-- 加進、拿掉清單裡的想做（卡片勾一下、「從這個清單拿掉」與復原、「從想做挑…」都用這一個）。
-- 已經在的再加、不在的再拿掉都算成功；回傳實際改了幾則
create function public.update_wish_collection_items(
  p_collection_id uuid,
  p_add uuid[] default '{}',
  p_remove uuid[] default '{}'
)
returns table (added integer, removed integer)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
  v_add uuid[] := coalesce(p_add, '{}');
  v_remove uuid[] := coalesce(p_remove, '{}');
  v_added integer;
  v_removed integer;
begin
  if cardinality(v_add) > 200 or cardinality(v_remove) > 200 then
    raise exception 'invalid_argument' using errcode = '22023';
  end if;
  perform 1 from public.wish_collections c
    where c.id = p_collection_id and c.user_id = v_user and c.deleted_at is null
    for update;
  if not found then
    raise exception 'collection_not_found' using errcode = 'P0002';
  end if;
  -- 加進的要是自己沒刪除的想做；拿掉的要是自己的（整批不做）
  if exists (
    select 1 from unnest(v_add) a(id)
    where not exists (select 1 from public.wishes w where w.id = a.id and w.user_id = v_user and w.deleted_at is null)
  ) or exists (
    select 1 from unnest(v_remove) r(id)
    where not exists (select 1 from public.wishes w where w.id = r.id and w.user_id = v_user)
  ) then
    raise exception 'wish_not_found' using errcode = 'P0002';
  end if;

  delete from public.wish_collection_items i
    where i.collection_id = p_collection_id and i.wish_id = any (v_remove) and not (i.wish_id = any (v_add));
  get diagnostics v_removed = row_count;

  insert into public.wish_collection_items (collection_id, wish_id, user_id)
    select p_collection_id, a.id, v_user from (select distinct unnest(v_add) as id) a
    on conflict do nothing;
  get diagnostics v_added = row_count;

  return query select v_added, v_removed;
end;
$$;

-- 想做頁的清單區塊：沒刪除的清單（新的在最後），還沒做、做過了的數量，與封面用的前 4 則（照清單裡的順序）。
-- 刪除的想做不算、不當封面
create function public.my_wish_collections()
returns table (
  id uuid,
  name text,
  created_at timestamptz,
  open_count integer,
  done_count integer,
  cover_wish_ids uuid[]
)
language sql
stable
security definer
set search_path = ''
as $$
  select c.id, c.name, c.created_at,
    coalesce(s.open_count, 0), coalesce(s.done_count, 0), coalesce(cv.ids, '{}')
  from public.wish_collections c
  left join lateral (
    select count(*) filter (where w.cooked_cook_id is null and w.done_at is null)::integer as open_count,
           count(*) filter (where w.cooked_cook_id is not null or w.done_at is not null)::integer as done_count
    from public.wish_collection_items i
    join public.wishes w on w.id = i.wish_id and w.deleted_at is null
    where i.collection_id = c.id
  ) s on true
  left join lateral (
    select array_agg(t.id order by t.created_at desc, t.id desc) as ids
    from (
      select w.id, w.created_at from public.wish_collection_items i
      join public.wishes w on w.id = i.wish_id and w.deleted_at is null
      where i.collection_id = c.id
      order by w.created_at desc, w.id desc
      limit 4
    ) t
  ) cv on true
  where c.user_id = (select auth.uid()) and c.deleted_at is null
  order by c.created_at, c.id;
$$;

revoke all on function
  public.create_wish_collection(uuid, text),
  public.rename_wish_collection(uuid, text),
  public.delete_wish_collection(uuid),
  public.restore_wish_collection(uuid),
  public.update_wish_collection_items(uuid, uuid[], uuid[]),
  public.my_wish_collections()
from public, anon, service_role;
grant execute on function
  public.create_wish_collection(uuid, text),
  public.rename_wish_collection(uuid, text),
  public.delete_wish_collection(uuid),
  public.restore_wish_collection(uuid),
  public.update_wish_collection_items(uuid, uuid[], uuid[]),
  public.my_wish_collections()
to authenticated;
revoke all on function private.clean_wish_collection_name(text), private.wish_collections_before_write(),
  private.wish_collection_items_before_insert() from public, anon, authenticated, service_role;

---------------------------------------------------------------------------
-- 4. add_wish：多 p_collection_ids
---------------------------------------------------------------------------
-- 簽名多一個參數就是另一個函式：先拿掉舊的，免得兩個版本都帶預設值時呼叫變得模糊。
-- 新的參數放最後面且有預設值，舊版 App 用 9 個具名參數呼叫照樣解析到這一個。
drop function public.add_wish(uuid, text, text, uuid, text, uuid, boolean, text, uuid);
create function public.add_wish(
  p_id uuid,
  p_title text,
  p_note text default null,
  p_ancestor_id uuid default null,
  p_dish_id text default null,
  p_source_cook_id uuid default null,
  p_shared boolean default false,
  p_share_text text default null,
  p_source_wish_id uuid default null,
  p_collection_ids uuid[] default null
)
returns public.wishes
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
  v_wish public.wishes;
  v_title text := btrim(coalesce(p_title, ''));
  v_dish text := p_dish_id;
  v_collections uuid[] := coalesce(p_collection_ids, '{}');
begin
  select * into v_wish from public.wishes w where w.id = p_id;
  if found then
    if v_wish.user_id <> v_user then
      raise exception 'wish_id_taken' using errcode = '23505';
    end if;
    return v_wish;
  end if;

  if v_title = '' then
    raise exception 'wish_title_required' using errcode = '23514';
  end if;
  if p_ancestor_id is not null and not exists (select 1 from public.ancestors a where a.id = p_ancestor_id) then
    raise exception 'ancestor_not_found' using errcode = 'P0002';
  end if;
  if p_dish_id is not null and not exists (select 1 from public.dishes d where d.id = p_dish_id) then
    raise exception 'dish_not_found' using errcode = 'P0002';
  end if;
  if p_source_cook_id is not null then
    if not private.can_view_cook(v_user, p_source_cook_id) or exists (
      select 1 from public.cooks c where c.id = p_source_cook_id and (c.user_id = v_user or c.status <> 'published')
    ) then
      raise exception 'source_not_available' using errcode = 'P0002';
    end if;
    select coalesce(v_dish, v.dish_id) into v_dish
      from public.cooks c join public.versions v on v.id = c.version_id where c.id = p_source_cook_id;
  end if;
  -- 朋友已分享、看得到、不是自己的、沒刪除的想做
  if p_source_wish_id is not null and not exists (
    select 1 from public.wishes sw
    where sw.id = p_source_wish_id and sw.user_id <> v_user and sw.shared_to_feed and sw.deleted_at is null
      and private.can_view_post(v_user, sw.id)
  ) then
    raise exception 'source_invalid' using errcode = '23514', detail = 'not_found';
  end if;
  -- 清單都要是自己沒刪除的，否則整筆不存
  if exists (
    select 1 from unnest(v_collections) x(id)
    where not exists (select 1 from public.wish_collections c where c.id = x.id and c.user_id = v_user and c.deleted_at is null)
  ) then
    raise exception 'collection_not_found' using errcode = 'P0002';
  end if;

  insert into public.wishes (id, user_id, title, note, dish_id, source_cook_id, ancestor_id, shared_to_feed, share_text, source_wish_id)
    values (p_id, v_user, v_title, nullif(btrim(p_note), ''), v_dish, p_source_cook_id, p_ancestor_id,
            coalesce(p_shared, false), nullif(btrim(p_share_text), ''), p_source_wish_id)
    returning * into v_wish;

  insert into public.wish_collection_items (collection_id, wish_id, user_id)
    select distinct x.id, p_id, v_user from unnest(v_collections) x(id)
    on conflict do nothing;
  return v_wish;
end;
$$;

revoke execute on function public.add_wish(uuid, text, text, uuid, text, uuid, boolean, text, uuid, uuid[]) from public, anon, service_role;
grant execute on function public.add_wish(uuid, text, text, uuid, text, uuid, boolean, text, uuid, uuid[]) to authenticated;

---------------------------------------------------------------------------
-- 5. 每日維護與產品事件
---------------------------------------------------------------------------

-- 清單：軟刪除超過保留期限就真正刪除（連同清單裡的關係，想做不受影響）
create function private.purge_deleted_wish_collections()
returns void
language sql
set search_path = ''
as $$
  delete from public.wish_collections c
  where c.deleted_at < now() - make_interval(days => (select a.soft_delete_retention_days from public.app_config a));
$$;
revoke execute on function private.purge_deleted_wish_collections() from public, anon, authenticated, service_role;

create or replace function private.run_daily_maintenance()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_step text;
  v_failed boolean := false;
begin
  -- 想做先處理：到期被刪掉之後，它參考的紀錄才可能真正刪除；匯總產品事件一定在刪除事件之前
  foreach v_step in array array[
    'purge_old_error_logs', 'purge_old_ai_usage', 'purge_old_notifications',
    'purge_deleted_wish_collections', 'purge_deleted_wishes', 'purge_deleted_cooks', 'purge_unclaimed_accounts',
    'refresh_unmatched_dish_names', 'rollup_recent_product_metrics', 'purge_old_product_events'
  ] loop
    begin
      execute format('select private.%I()', v_step);
    exception when others then
      v_failed := true;
      perform private.log_error('cron', 'daily_maintenance_failed', v_step, 'critical');
    end;
  end loop;

  if not v_failed then
    perform private.log_error('cron', 'daily_maintenance_ok', 'daily_maintenance', 'info');
  end if;
end;
$$;

-- 產品事件白名單（和 packages/core 一致，有測試比對）：加 wish_collection.*
create or replace function private.product_event_names()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['app.open', 'screen.view', 'cook.start', 'cook.photos_picked', 'cook.publish', 'cook.abandon', 'cook.draft_saved', 'cook.draft_published', 'cook.edited', 'cook.starred', 'cook.deleted', 'cook.restored', 'version.branched', 'link.pasted', 'share_in.received', 'wish.add', 'wish.cooked', 'wish.marked_done', 'wish.deleted', 'wish_collection.created', 'wish_collection.deleted', 'wish_collection.items_changed', 'friend.added', 'friend.muted', 'friend.removed', 'friend.blocked', 'friend.suggestion_dismissed', 'welcome.hidden', 'invite.created', 'invite.shared', 'social.reaction', 'social.comment', 'social.comment_deleted', 'social.reactors_opened', 'social.comment_reaction', 'notification.opened', 'push.ask', 'push.permission', 'push.toggled', 'feed.end_reached', 'feed.new_loaded', 'onboarding.step', 'settings.changed', 'error']
$$;
