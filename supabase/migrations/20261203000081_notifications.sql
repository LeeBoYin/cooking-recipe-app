-- 2-07 通知中心
-- 1. 建立通知的共同規則（BEFORE INSERT 觸發器）：收件人關掉那一類、動作的人和收件人封鎖了彼此、自己通知自己，一律不建立
-- 2. 有人想做你的菜（wish_your_cook）、有人接著做／也做了你的菜（continued_your_cook、adopted_your_cook）
-- 3. 讀取：my_notifications（照可見範圍與封鎖過濾，帶暱稱與動態標題）、has_unread_notifications、mark_notifications_read
-- 4. Realtime：notifications 推給收件人
-- 5. 產品事件白名單：notification.opened

---------------------------------------------------------------------------
-- 1. 共同規則
---------------------------------------------------------------------------

create function private.notify_enabled(p_user uuid, p_type text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select (s.notify ->> p_type)::boolean from public.user_settings s where s.user_id = p_user), true);
$$;
revoke execute on function private.notify_enabled(uuid, text) from public, anon, authenticated, service_role;

create function private.notifications_before_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.notify_enabled(new.user_id, new.type) then
    return null;
  end if;
  if cardinality(new.actor_ids) > 0 and (
    new.user_id = any (new.actor_ids)
    or exists (select 1 from unnest(new.actor_ids) a where private.is_blocked(new.user_id, a))
  ) then
    return null;
  end if;
  return new;
end;
$$;
revoke execute on function private.notifications_before_insert() from public, anon, authenticated, service_role;

create trigger notifications_rules before insert on public.notifications
  for each row execute function private.notifications_before_insert();

-- 合併：收件人關掉那一類時，連已經存在的未讀通知也不再更新
create or replace function private.notify_merge(p_user uuid, p_type text, p_post_id uuid, p_actor uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_minutes integer;
  v_id uuid;
  v_actors uuid[];
  v_count integer;
begin
  if not private.notify_enabled(p_user, p_type) then
    return;
  end if;
  select c.notification_merge_minutes into v_minutes from public.app_config c;
  select n.id, n.actor_ids, n.actor_count into v_id, v_actors, v_count
  from public.notifications n
  where n.user_id = p_user and n.type = p_type and n.post_id = p_post_id
    and n.read_at is null
    and n.updated_at > now() - make_interval(mins => coalesce(v_minutes, 10))
  order by n.updated_at desc
  limit 1
  for update;

  if found then
    update public.notifications n set
      actor_ids = case
        when p_actor = any (v_actors) then v_actors
        else (array[p_actor] || v_actors)[1:3]
      end,
      actor_count = case when p_actor = any (v_actors) then v_count else v_count + 1 end,
      item_count = n.item_count + 1,
      updated_at = now()
    where n.id = v_id;
  else
    insert into public.notifications (user_id, type, actor_ids, actor_count, item_count, post_id)
    values (p_user, p_type, array[p_actor], 1, 1, p_post_id);
  end if;
end;
$$;

---------------------------------------------------------------------------
-- 2. 想做、接著做
---------------------------------------------------------------------------

-- 想做分享到動態、而且是從朋友的紀錄按「我也想做」開始的（source_cook_id）：通知那筆紀錄的作者。
-- 同一個人對同一筆紀錄只通知一次（取消分享再分享不會再通知）；沒分享的想做不通知。
create function private.notify_wish_shared()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid;
begin
  if not new.shared_to_feed or new.deleted_at is not null or new.source_cook_id is null then
    return null;
  end if;
  if tg_op = 'UPDATE' and old.shared_to_feed then
    return null;
  end if;
  select c.user_id into v_owner from public.cooks c
    where c.id = new.source_cook_id and c.status = 'published' and c.deleted_at is null and c.purged_at is null;
  if v_owner is null or v_owner = new.user_id or not private.is_friend(v_owner, new.user_id) then
    return null;
  end if;
  if exists (
    select 1 from public.notifications n
    where n.user_id = v_owner and n.type = 'wish_your_cook' and n.post_id = new.source_cook_id and n.actor_ids = array[new.user_id]
  ) then
    return null;
  end if;
  insert into public.notifications (user_id, type, actor_ids, post_id)
    values (v_owner, 'wish_your_cook', array[new.user_id], new.source_cook_id);
  return null;
end;
$$;
revoke execute on function private.notify_wish_shared() from public, anon, authenticated, service_role;

create trigger wishes_notify after insert or update of shared_to_feed on public.wishes
  for each row execute function private.notify_wish_shared();

-- 紀錄發佈時，接著做（continue）的朋友紀錄作者收到 continued_your_cook；
-- 接在自己已有的版本後面（adopt）的收到 adopted_your_cook。看不到這一筆紀錄（私人、場地）的人不通知。
create function private.notify_cook_published()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
begin
  for r in
    select s.kind, s.source_cook_id, u.user_id as owner_id
    from public.cook_sources s
    join public.cooks u on u.id = s.source_cook_id
    where s.cook_id = new.id and s.kind in ('continue', 'adopt')
      and u.status = 'published' and u.deleted_at is null and u.purged_at is null
      and u.user_id is not null and u.user_id <> new.user_id
  loop
    if private.can_view_cook(r.owner_id, new.id) then
      insert into public.notifications (user_id, type, actor_ids, post_id)
        values (r.owner_id, case r.kind when 'continue' then 'continued_your_cook' else 'adopted_your_cook' end,
                array[new.user_id], r.source_cook_id);
    end if;
  end loop;
  return null;
end;
$$;
revoke execute on function private.notify_cook_published() from public, anon, authenticated, service_role;

create trigger cooks_notify after update of status on public.cooks
  for each row when (old.status is distinct from 'published' and new.status = 'published')
  execute function private.notify_cook_published();

---------------------------------------------------------------------------
-- 3. 讀取
---------------------------------------------------------------------------

-- 看得到的通知：關聯的動態還看得到、而且動作的人不全是被封鎖的
create function private.visible_notifications(p_user uuid)
returns setof public.notifications
language sql
stable
security definer
set search_path = ''
as $$
  select n.* from public.notifications n
  where n.user_id = p_user
    and (n.post_id is null or private.can_view_post(p_user, n.post_id))
    and (
      cardinality(n.actor_ids) = 0
      or exists (select 1 from unnest(n.actor_ids) a where not private.is_blocked(p_user, a))
    );
$$;
revoke execute on function private.visible_notifications(uuid) from public, anon, authenticated, service_role;

-- 通知中心：新的（updated_at）在前；通知不含內容文字，這裡讀暱稱與動態的標題。
-- actor_names 只放看得到身分、沒被封鎖的人（最多 3 位），其他人畫面顯示成「一位朋友」。
create function public.my_notifications(
  p_before_updated_at timestamptz default null,
  p_before_id uuid default null,
  p_limit integer default 30
)
returns table (
  id uuid,
  type text,
  actor_names text[],
  actor_count integer,
  item_count integer,
  post_id uuid,
  post_kind text,
  post_title text,
  read_at timestamptz,
  updated_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
  v_limit integer := least(greatest(coalesce(p_limit, 30), 1), 50);
begin
  return query
  select
    n.id, n.type,
    coalesce((
      select array_agg(i.display_name order by a.ord)
      from unnest(n.actor_ids) with ordinality as a(uid, ord)
      join public.user_identities i on i.user_id = a.uid
      where not private.is_blocked(v_user, a.uid) and private.can_see_identity(a.uid)
    ), '{}'),
    n.actor_count, n.item_count, n.post_id, p.kind,
    case when n.post_id is null then null else coalesce(ck.title, w.title) end,
    n.read_at, n.updated_at
  from private.visible_notifications(v_user) n
  left join public.posts p on p.id = n.post_id
  left join public.cooks ck on ck.id = n.post_id and p.kind = 'cook'
  left join public.wishes w on w.id = n.post_id and p.kind = 'wish'
  where p_before_updated_at is null
     or (n.updated_at, n.id) < (p_before_updated_at, coalesce(p_before_id, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid))
  order by n.updated_at desc, n.id desc
  limit v_limit;
end;
$$;

-- 鈴鐺上的圓點：有沒有還沒讀的（不給數字）
create function public.has_unread_notifications()
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
begin
  return exists (select 1 from private.visible_notifications(v_user) n where n.read_at is null);
end;
$$;

-- 標成已讀：p_ids 是 null 就是全部（自己的）；已經讀過的不動
create function public.mark_notifications_read(p_ids uuid[] default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
begin
  update public.notifications n set read_at = now()
  where n.user_id = v_user and n.read_at is null and (p_ids is null or n.id = any (p_ids));
end;
$$;

revoke execute on function
  public.my_notifications(timestamptz, uuid, integer),
  public.has_unread_notifications(),
  public.mark_notifications_read(uuid[])
  from public, anon, service_role;
grant execute on function
  public.my_notifications(timestamptz, uuid, integer),
  public.has_unread_notifications(),
  public.mark_notifications_read(uuid[])
  to authenticated;

---------------------------------------------------------------------------
-- 4. Realtime
---------------------------------------------------------------------------

alter publication supabase_realtime add table public.notifications;

---------------------------------------------------------------------------
-- 5. 產品事件白名單：加上 notification.opened
---------------------------------------------------------------------------

create or replace function private.product_event_names()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['app.open', 'screen.view', 'cook.start', 'cook.photos_picked', 'cook.publish', 'cook.abandon', 'cook.draft_saved', 'cook.draft_published', 'cook.edited', 'cook.starred', 'cook.deleted', 'cook.restored', 'version.branched', 'link.pasted', 'share_in.received', 'wish.add', 'wish.cooked', 'wish.deleted', 'friend.added', 'friend.muted', 'friend.removed', 'friend.blocked', 'friend.suggestion_dismissed', 'welcome.hidden', 'social.reaction', 'social.comment', 'social.comment_deleted', 'notification.opened', 'feed.end_reached', 'feed.new_loaded', 'onboarding.step', 'settings.changed', 'error']
$$;
