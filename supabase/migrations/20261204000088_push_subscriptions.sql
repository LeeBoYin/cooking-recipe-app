-- 3-06b 推播通知
-- 1. push_subscriptions：每台裝置一筆訂閱（05 PushSubscription）；本人只能讀、刪自己的，新增與更新走 subscribe_push
-- 2. subscribe_push／unsubscribe_push：手機訂閱與取消
-- 3. 通知建立後（AFTER INSERT）用 pg_net 叫 push 函式；合併進既有通知時不再推（沿用通知的合併規則），
--    關掉的類別、封鎖、自己通知自己在建立通知時就擋掉了，所以不會走到這裡
-- 4. push_prepare／push_report：給 push 函式（service_role）讀要送的內容、回報結果；失效的訂閱（404／410）刪除，連續失敗 5 次刪除
-- 5. 產品事件白名單：push.ask、push.permission、push.toggled
-- 只加新表與新函式，不動現有資料。

---------------------------------------------------------------------------
-- 1. 資料表
---------------------------------------------------------------------------

create table public.push_subscriptions (
  id uuid primary key default private.uuid_v7() check (private.is_uuid_v7(id)),
  user_id uuid not null references auth.users (id) on delete cascade,
  endpoint text not null unique check (endpoint like 'https://%' and length(endpoint) <= 2000),
  p256dh text not null check (length(p256dh) between 40 and 200),
  auth_secret text not null check (length(auth_secret) between 10 and 100),
  platform text not null check (platform in ('ios', 'android', 'desktop')),
  created_at timestamptz not null default now(),
  last_success_at timestamptz,
  failure_count integer not null default 0 check (failure_count >= 0)
);

create index push_subscriptions_user on public.push_subscriptions (user_id);

alter table public.push_subscriptions enable row level security;

-- 本人只能讀、刪自己的訂閱；新增與更新只走 subscribe_push（不信任手機直接寫）
-- 訂閱的金鑰不給手機讀（只有 push 函式用得到）
revoke all on public.push_subscriptions from anon, authenticated;
grant select (id, user_id, platform, created_at) on public.push_subscriptions to authenticated;
grant delete on public.push_subscriptions to authenticated;

create policy push_subscriptions_select_own on public.push_subscriptions
  for select to authenticated using (user_id = (select auth.uid()));
create policy push_subscriptions_delete_own on public.push_subscriptions
  for delete to authenticated using (user_id = (select auth.uid()));

---------------------------------------------------------------------------
-- 2. 訂閱與取消
---------------------------------------------------------------------------

-- 同一個 endpoint 已經存在就更新（換帳號登入同一支手機時，訂閱改歸現在的人）；每人最多留 10 台，多的刪最舊的
create function public.subscribe_push(p_endpoint text, p_p256dh text, p_auth_secret text, p_platform text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
begin
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth_secret, platform)
  values (v_user, p_endpoint, p_p256dh, p_auth_secret, p_platform)
  on conflict (endpoint) do update set
    user_id = excluded.user_id,
    p256dh = excluded.p256dh,
    auth_secret = excluded.auth_secret,
    platform = excluded.platform,
    failure_count = 0;

  delete from public.push_subscriptions s
  where s.user_id = v_user
    and s.id in (
      select o.id from public.push_subscriptions o
      where o.user_id = v_user
      order by o.created_at desc, o.id desc
      offset 10
    );
end;
$$;

create function public.unsubscribe_push(p_endpoint text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
begin
  delete from public.push_subscriptions s where s.user_id = v_user and s.endpoint = p_endpoint;
end;
$$;

revoke execute on function public.subscribe_push(text, text, text, text), public.unsubscribe_push(text)
  from public, anon, service_role;
grant execute on function public.subscribe_push(text, text, text, text), public.unsubscribe_push(text) to authenticated;

---------------------------------------------------------------------------
-- 3. 通知建立後叫 push 函式
---------------------------------------------------------------------------

-- 函式網址放在 Supabase Vault（名稱 push_url）；通行證沿用 background_jobs_token。沒設就什麼都不做。
-- 任何錯誤都不影響通知本身的建立。只送通知的編號，內容由 push 函式回資料庫讀。
create function private.dispatch_push()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text;
  v_token text;
begin
  if not exists (select 1 from public.push_subscriptions s where s.user_id = new.user_id) then
    return null;
  end if;
  begin
    select decrypted_secret into v_url from vault.decrypted_secrets where name = 'push_url';
    select decrypted_secret into v_token from vault.decrypted_secrets where name = 'background_jobs_token';
    if v_url is null or v_token is null then
      return null;
    end if;
    perform net.http_post(
      url := v_url,
      headers := jsonb_build_object('content-type', 'application/json', 'authorization', 'Bearer ' || v_token),
      body := jsonb_build_object('notification_id', new.id),
      timeout_milliseconds := 10000
    );
  exception when others then
    null;
  end;
  return null;
end;
$$;
revoke execute on function private.dispatch_push() from public, anon, authenticated, service_role;

create trigger notifications_push after insert on public.notifications
  for each row execute function private.dispatch_push();

---------------------------------------------------------------------------
-- 4. 給 push 函式用
---------------------------------------------------------------------------

-- 要送什麼、送給哪些裝置。沒有該送的（通知不在了、已讀、看不到、沒有訂閱）回 null。
-- 內容只有通知的類型、看得到身分的人的暱稱、動態的標題（和通知中心顯示的一樣），不含任何留言或內文。
create function public.push_prepare(p_notification_id uuid)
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

  return jsonb_build_object(
    'type', n.type,
    'actor_names', to_jsonb(v_names),
    'actor_count', n.actor_count,
    'post_id', n.post_id,
    'post_kind', v_kind,
    'post_title', v_title,
    'subscriptions', v_subs
  );
end;
$$;

-- 回報結果：p_results 是 [{id, status}]；status＝ok、gone（404／410，訂閱失效）、failed。
-- 失效的刪掉；其他失敗累計，連續 5 次刪掉；成功就歸零。
create function public.push_report(p_results jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
begin
  for r in select (e ->> 'id')::uuid as id, e ->> 'status' as status from jsonb_array_elements(p_results) e loop
    if r.status = 'ok' then
      update public.push_subscriptions s set last_success_at = now(), failure_count = 0 where s.id = r.id;
    elsif r.status = 'gone' then
      delete from public.push_subscriptions s where s.id = r.id;
    elsif r.status = 'failed' then
      update public.push_subscriptions s set failure_count = s.failure_count + 1 where s.id = r.id;
      delete from public.push_subscriptions s where s.id = r.id and s.failure_count >= 5;
    end if;
  end loop;
end;
$$;

revoke execute on function public.push_prepare(uuid), public.push_report(jsonb) from public, anon, authenticated;
grant execute on function public.push_prepare(uuid), public.push_report(jsonb) to service_role;

---------------------------------------------------------------------------
-- 5. 產品事件白名單（和 packages/core 一致，有測試比對）
---------------------------------------------------------------------------

create or replace function private.product_event_names()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['app.open', 'screen.view', 'cook.start', 'cook.photos_picked', 'cook.publish', 'cook.abandon', 'cook.draft_saved', 'cook.draft_published', 'cook.edited', 'cook.starred', 'cook.deleted', 'cook.restored', 'version.branched', 'link.pasted', 'share_in.received', 'wish.add', 'wish.cooked', 'wish.deleted', 'friend.added', 'friend.muted', 'friend.removed', 'friend.blocked', 'friend.suggestion_dismissed', 'welcome.hidden', 'invite.created', 'invite.shared', 'social.reaction', 'social.comment', 'social.comment_deleted', 'notification.opened', 'push.ask', 'push.permission', 'push.toggled', 'feed.end_reached', 'feed.new_loaded', 'onboarding.step', 'settings.changed', 'error']
$$;
