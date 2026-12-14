-- 2-46 回報問題與給建議（02 N〈回報問題／給建議〉、K；05 Feedback、Notification；16 第三～六節）
-- 1. feedback 表：只經函式讀寫
-- 2. 私有 bucket `feedback`：本人只能上傳到自己的前綴，不能讀、不能覆寫、不能刪
-- 3. submit_feedback、my_feedback
-- 4. 後台：admin_list_feedback、admin_resolve_feedback；總覽多回新的回饋則數
-- 5. 通知類型 feedback_reply（沒有開關）：my_notifications、push_prepare 多回 feedback_id
-- 6. maintenance 清截圖用的兩個函式
-- 7. 產品事件白名單：feedback.sent
-- 只加資料表、欄位、函式；不動現有資料。

---------------------------------------------------------------------------
-- 1. 資料表
---------------------------------------------------------------------------

create table public.feedback (
  id uuid primary key check (private.is_uuid_v7(id)),
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('bug', 'idea')),
  message text not null check (char_length(message) between 1 and 1000),
  screenshot_count integer not null default 0 check (screenshot_count between 0 and 3),
  app_version text not null check (char_length(app_version) between 1 and 32),
  platform text not null check (platform in ('ios', 'android', 'desktop')),
  installed boolean not null,
  status text not null default 'new' check (status in ('new', 'done')),
  reply text check (reply is null or char_length(reply) between 1 and 300),
  -- 標成已處理的時間；截圖在這之後 30 天刪除
  handled_at timestamptz,
  screenshots_deleted_at timestamptz,
  created_at timestamptz not null default now()
);
create index feedback_user on public.feedback (user_id, created_at desc);
create index feedback_status on public.feedback (status, created_at desc, id desc);

alter table public.feedback enable row level security;
-- 沒有任何角色能直接讀寫（沒有政策、不授權），只經下面的函式
revoke all on public.feedback from public, anon, authenticated, service_role;

---------------------------------------------------------------------------
-- 2. 截圖的 Storage
---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('feedback', 'feedback', false, 1048576, array['image/webp'])
on conflict (id) do update set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- 路徑一定是 users/{自己}/{回報 ID}/{1..3}.webp
create function private.can_upload_feedback(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_active_user()
    and p_name ~ '^users/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}/[1-3]\.webp$'
    and split_part(p_name, '/', 2) = (select auth.uid())::text;
$$;
revoke execute on function private.can_upload_feedback(text) from public, anon, service_role;
grant execute on function private.can_upload_feedback(text) to authenticated;

-- 只有上傳：沒有讀、覆寫、刪除的政策
create policy "回報截圖：只能上傳到自己的前綴" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'feedback' and private.can_upload_feedback(name));

---------------------------------------------------------------------------
-- 3. 送出與自己的回報
---------------------------------------------------------------------------

create function public.submit_feedback(
  p_id uuid,
  p_kind text,
  p_message text,
  p_screenshot_count integer,
  p_app_version text,
  p_platform text,
  p_installed boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
  v_owner uuid;
  v_message text := regexp_replace(coalesce(p_message, ''), '^\s+|\s+$', '', 'g');
  i integer;
begin
  -- 同一個人的送出排隊，次數上限與重送才判得準
  perform pg_advisory_xact_lock(hashtextextended('feedback:' || v_user::text, 0));

  select f.user_id into v_owner from public.feedback f where f.id = p_id;
  if found then
    if v_owner <> v_user then
      raise exception 'invalid_argument' using errcode = '22023';
    end if;
    return; -- 重送
  end if;

  if p_id is null or not coalesce(private.is_uuid_v7(p_id), false)
     or p_kind is null or p_kind not in ('bug', 'idea')
     or char_length(v_message) not between 1 and 1000
     or p_screenshot_count is null or p_screenshot_count not between 0 and 3
     or p_app_version is null or char_length(p_app_version) not between 1 and 32
     or p_platform is null or p_platform not in ('ios', 'android', 'desktop')
     or p_installed is null then
    raise exception 'invalid_argument' using errcode = '22023';
  end if;

  if (select count(*) from public.feedback f where f.user_id = v_user and f.created_at > now() - interval '24 hours') >= 10 then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;

  for i in 1..p_screenshot_count loop
    if not exists (
      select 1 from storage.objects o
      where o.bucket_id = 'feedback' and o.name = format('users/%s/%s/%s.webp', v_user, p_id, i)
    ) then
      raise exception 'screenshot_missing' using errcode = '23514';
    end if;
  end loop;

  insert into public.feedback (id, user_id, kind, message, screenshot_count, app_version, platform, installed)
    values (p_id, v_user, p_kind, v_message, p_screenshot_count, p_app_version, p_platform, p_installed);
end;
$$;
revoke execute on function public.submit_feedback(uuid, text, text, integer, text, text, boolean) from public, anon, service_role;
grant execute on function public.submit_feedback(uuid, text, text, integer, text, text, boolean) to authenticated;

-- 「你的回報」頁；別人的和不存在一樣回覆
create function public.my_feedback(p_id uuid)
returns table (kind text, message text, created_at timestamptz, reply text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
begin
  return query
  select f.kind, f.message, f.created_at, f.reply from public.feedback f where f.id = p_id and f.user_id = v_user;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
end;
$$;
revoke execute on function public.my_feedback(uuid) from public, anon, service_role;
grant execute on function public.my_feedback(uuid) to authenticated;

---------------------------------------------------------------------------
-- 4. 後台
---------------------------------------------------------------------------

-- 使用者主動送出的內容：02 N 列出的例外。新的在前，照 (created_at, id) 分頁
create function public.admin_list_feedback(
  p_admin uuid,
  p_status text default 'new',
  p_before_created_at timestamptz default null,
  p_before_id uuid default null,
  p_limit integer default 30
)
returns table (
  id uuid,
  kind text,
  message text,
  screenshot_count integer,
  screenshots_deleted_at timestamptz,
  app_version text,
  platform text,
  installed boolean,
  status text,
  reply text,
  handled_at timestamptz,
  created_at timestamptz,
  user_id uuid,
  display_name text,
  avatar_path text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 30), 1), 100);
begin
  perform private.assert_admin(p_admin);
  if p_status is null or p_status not in ('new', 'done') then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  return query
  select f.id, f.kind, f.message, f.screenshot_count, f.screenshots_deleted_at, f.app_version, f.platform, f.installed,
    f.status, f.reply, f.handled_at, f.created_at, f.user_id, i.display_name,
    (select p.thumb_path from public.photos p where p.owner_type = 'avatar' and p.owner_id = f.user_id limit 1)
  from public.feedback f
  left join public.user_identities i on i.user_id = f.user_id
  where f.status = p_status
    and (p_before_created_at is null
      or (f.created_at, f.id) < (p_before_created_at, coalesce(p_before_id, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)))
  order by f.created_at desc, f.id desc
  limit v_limit;
end;
$$;
revoke execute on function public.admin_list_feedback(uuid, text, timestamptz, uuid, integer) from public, anon, authenticated;
grant execute on function public.admin_list_feedback(uuid, text, timestamptz, uuid, integer) to service_role;

---------------------------------------------------------------------------
-- 5. 通知（admin_resolve_feedback 會用到，先建欄位）
---------------------------------------------------------------------------

alter table public.notifications add column feedback_id uuid references public.feedback (id) on delete cascade;
create index notifications_feedback on public.notifications (feedback_id) where feedback_id is not null;

alter table public.notifications drop constraint notifications_type_check;
alter table public.notifications
  add constraint notifications_type_check check (type in (
    'wish_your_cook', 'continued_your_cook', 'comment', 'comment_reply', 'reaction', 'comment_reaction',
    'invitee_joined', 'friend_request', 'try_later_your_cook', 'adopted_your_cook', 'look_invite', 'feedback_reply'
  ));

-- feedback_reply 沒有開關：user_settings.notify 的格式不收這個鍵，notify_enabled 查不到就是開著

create function public.admin_resolve_feedback(p_admin uuid, p_id uuid, p_reply text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.feedback;
  v_reply text := nullif(regexp_replace(coalesce(p_reply, ''), '^\s+|\s+$', '', 'g'), '');
begin
  perform private.assert_admin(p_admin);
  if v_reply is not null and char_length(v_reply) > 300 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  select * into v_row from public.feedback f where f.id = p_id for update;
  if not found then
    raise exception 'feedback_not_found' using errcode = 'P0002';
  end if;
  -- 按兩次不會送第二則通知
  if v_row.status = 'done' then
    raise exception 'feedback_handled' using errcode = 'P0001';
  end if;
  update public.feedback f set status = 'done', reply = v_reply, handled_at = now() where f.id = p_id;
  if v_reply is not null then
    insert into public.notifications (user_id, type, actor_ids, actor_count, feedback_id)
      values (v_row.user_id, 'feedback_reply', '{}', 0, p_id);
  end if;
  -- 紀錄只寫有沒有回覆，不寫回覆與回報的文字
  perform private.audit_admin(p_admin, 'feedback.resolve', 'feedback', p_id::text, jsonb_build_object('replied', v_reply is not null));
end;
$$;
revoke execute on function public.admin_resolve_feedback(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.admin_resolve_feedback(uuid, uuid, text) to service_role;

-- 總覽多一格「新的回饋」
create or replace function public.admin_get_overview(p_admin uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_budget jsonb := private.ai_budget_state(now());
begin
  perform private.assert_admin(p_admin);
  return jsonb_build_object(
    'registered_users', (select count(*) from public.user_profiles),
    'active_users_30d', (
      select count(*) from public.user_profiles p join auth.users u on u.id = p.user_id
      where greatest(p.last_active_at, u.last_sign_in_at) >= now() - interval '30 days'
    ),
    'pending_invites', (select count(*) from public.invites i where i.status = 'pending' and i.expires_at > now()),
    'new_feedback', (select count(*) from public.feedback f where f.status = 'new'),
    'ai_spent_usd', v_budget -> 'spent_usd',
    'ai_budget_usd', v_budget -> 'budget_usd',
    'storage_bytes', (select coalesce(sum((o.metadata ->> 'size')::bigint), 0) from storage.objects o),
    'database_bytes', pg_database_size(current_database()),
    'errors_7d', (
      select coalesce(sum(e.count), 0) from public.error_logs e
      where e.last_at >= now() - interval '7 days' and e.severity in ('warning', 'critical')
    ),
    'critical_errors_7d', (
      select coalesce(sum(e.count), 0) from public.error_logs e
      where e.last_at >= now() - interval '7 days' and e.severity = 'critical'
    )
  );
end;
$$;

-- 回傳多一欄：要先刪掉再建（舊版 App 照欄位名稱讀，多的欄位不影響）
drop function public.my_notifications(timestamptz, uuid, integer);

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
  target_cook_id uuid,
  read_at timestamptz,
  updated_at timestamptz,
  reaction_kinds text[],
  feedback_id uuid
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
    n.target_cook_id,
    n.read_at, n.updated_at,
    case when n.type = 'reaction' and n.post_id is not null
      then private.notification_reaction_kinds(v_user, n.post_id, n.actor_ids) end,
    n.feedback_id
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
revoke execute on function public.my_notifications(timestamptz, uuid, integer) from public, anon, service_role;
grant execute on function public.my_notifications(timestamptz, uuid, integer) to authenticated;

-- 推播：多回傳 feedback_id（點了去「你的回報」頁）
create or replace function public.push_prepare(p_notification_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  n public.notifications;
  v_names text[];
  v_kind text;
  v_title text;
  v_subs jsonb;
  v_reactions text[];
begin
  select * into n from public.notifications x where x.id = p_notification_id and x.read_at is null;
  if not found then
    return null;
  end if;
  if not exists (select 1 from private.visible_notifications(n.user_id) v where v.id = n.id) then
    return null;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth_secret)), '[]')
    into v_subs
  from public.push_subscriptions s where s.user_id = n.user_id;
  if jsonb_array_length(v_subs) = 0 then
    return null;
  end if;

  -- 可見範圍的判斷用「收通知的人」的身分
  perform set_config('request.jwt.claims', json_build_object('sub', n.user_id, 'role', 'authenticated')::text, true);

  select coalesce(array_agg(i.display_name order by a.ord), '{}') into v_names
  from unnest(n.actor_ids) with ordinality as a(uid, ord)
  join public.user_identities i on i.user_id = a.uid
  where not private.is_blocked(n.user_id, a.uid) and private.can_see_identity(a.uid);

  if n.post_id is not null then
    select p.kind, coalesce(ck.title, w.title) into v_kind, v_title
    from public.posts p
    left join public.cooks ck on ck.id = p.id and p.kind = 'cook'
    left join public.wishes w on w.id = p.id and p.kind = 'wish'
    where p.id = n.post_id;
  end if;

  -- 反應通知：延遲期間反應全取消了就沒東西可說，不推
  if n.type = 'reaction' and n.post_id is not null then
    v_reactions := private.notification_reaction_kinds(n.user_id, n.post_id, n.actor_ids);
    if cardinality(v_reactions) = 0 then
      return null;
    end if;
  end if;

  return jsonb_build_object(
    'type', n.type,
    'actor_names', to_jsonb(v_names),
    'actor_count', n.actor_count,
    'post_id', n.post_id,
    'post_kind', v_kind,
    'post_title', v_title,
    'target_cook_id', n.target_cook_id,
    'reaction_kinds', to_jsonb(v_reactions),
    'feedback_id', n.feedback_id,
    'subscriptions', v_subs
  );
end;
$$;

---------------------------------------------------------------------------
-- 6. 截圖清理（maintenance 函式，02 N〈保留〉）
---------------------------------------------------------------------------

-- 該刪掉的截圖檔：不屬於任何「還要留著」的回報，而且上傳超過 24 小時。
-- 包含：已處理超過 30 天的、帳號刪除後回報已經連動刪掉的、選了截圖但沒送出的
create function public.list_stale_feedback_screenshots(p_limit integer default 100)
returns setof text
language sql
stable
security definer
set search_path = ''
as $$
  select o.name from storage.objects o
  where o.bucket_id = 'feedback'
    and o.created_at < now() - interval '24 hours'
    and not exists (
      select 1 from public.feedback f
      cross join lateral generate_series(1, f.screenshot_count) as g(n)
      where f.screenshots_deleted_at is null
        and (f.handled_at is null or f.handled_at > now() - interval '30 days')
        and o.name = format('users/%s/%s/%s.webp', f.user_id, f.id, g.n)
    )
  order by o.name
  limit least(greatest(coalesce(p_limit, 100), 1), 1000);
$$;
revoke execute on function public.list_stale_feedback_screenshots(integer) from public, anon, authenticated;
grant execute on function public.list_stale_feedback_screenshots(integer) to service_role;

-- 檔案真的刪掉之後才記下 screenshots_deleted_at（後台不再顯示）；回傳記了幾則
create function public.mark_feedback_screenshots_deleted()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  update public.feedback f set screenshots_deleted_at = now()
  where f.screenshot_count > 0
    and f.screenshots_deleted_at is null
    and f.handled_at <= now() - interval '30 days'
    and not exists (
      select 1 from storage.objects o
      where o.bucket_id = 'feedback' and o.name like format('users/%s/%s/', f.user_id, f.id) || '%'
    );
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke execute on function public.mark_feedback_screenshots_deleted() from public, anon, authenticated;
grant execute on function public.mark_feedback_screenshots_deleted() to service_role;

---------------------------------------------------------------------------
-- 7. 產品事件白名單（和 packages/core 一致，有測試比對）
---------------------------------------------------------------------------

create or replace function private.product_event_names()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['app.open', 'screen.view', 'cook.start', 'cook.photos_picked', 'cook.publish', 'cook.abandon', 'cook.draft_saved', 'cook.draft_published', 'cook.edited', 'cook.starred', 'cook.deleted', 'cook.restored', 'version.branched', 'link.pasted', 'share_in.received', 'wish.add', 'wish.cooked', 'wish.marked_done', 'wish.deleted', 'wish_collection.created', 'wish_collection.deleted', 'wish_collection.items_changed', 'friend.added', 'friend.muted', 'friend.removed', 'friend.blocked', 'friend.suggestion_dismissed', 'welcome.hidden', 'invite.created', 'invite.shared', 'invite_card.shown', 'invite_card.closed', 'social.reaction', 'social.comment', 'social.comment_deleted', 'social.reactors_opened', 'social.comment_reaction', 'notification.opened', 'push.ask', 'push.permission', 'push.toggled', 'feed.end_reached', 'feed.new_loaded', 'onboarding.step', 'footprint.shared', 'cook_card.shared', 'feedback.sent', 'settings.changed', 'error']
$$;
