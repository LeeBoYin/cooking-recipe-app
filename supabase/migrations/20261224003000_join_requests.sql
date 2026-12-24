-- 2-142 想加入（02 L〈想加入〉、05 JoinRequest、16）
-- 1. join_requests、join_request_attempts：沒有任何 API 角色能直接讀寫
-- 2. 通知類型 join_request 與開關
-- 3. submit_join_request（只有 service_role，給 share 函式）
-- 4. my_join_requests、accept_join_request、dismiss_join_request（作者）
-- 5. my_invites 多回「給誰」
-- 6. 產品事件 join_request.handled、每日維護的清理
-- 只加資料表、函式與允許的值；不動現有資料。舊版 App 存的通知設定照樣算數。

---------------------------------------------------------------------------
-- 1. 資料表
---------------------------------------------------------------------------

create table public.join_requests (
  id uuid primary key default private.uuid_v7() check (private.is_uuid_v7(id)),
  owner_user_id uuid not null references auth.users (id) on delete cascade,
  -- 從哪一筆公開頁來
  cook_id uuid references public.cooks (id) on delete set null,
  -- 對方自己填的，沒有驗證過
  name text not null check (char_length(name) between 1 and 20 and name = btrim(name)),
  status text not null default 'pending' check (status in ('pending', 'invited', 'dismissed')),
  invite_id uuid references public.invites (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index join_requests_pending_name on public.join_requests (owner_user_id, btrim(name)) where status = 'pending';
create index join_requests_owner on public.join_requests (owner_user_id, created_at);
create index join_requests_cook on public.join_requests (cook_id);
create index join_requests_invite on public.join_requests (invite_id);
create index join_requests_created on public.join_requests (created_at);

create trigger set_timestamps before update on public.join_requests
  for each row execute function private.set_timestamps();

alter table public.join_requests enable row level security;
revoke all on public.join_requests from public, anon, authenticated, service_role;

-- 限速用：來源位址打亂後的代碼與時間。不和名字放在一起
create table public.join_request_attempts (
  id uuid primary key default private.uuid_v7() check (private.is_uuid_v7(id)),
  source_hash text not null check (char_length(source_hash) between 1 and 128),
  created_at timestamptz not null default now()
);
create index join_request_attempts_source on public.join_request_attempts (source_hash, created_at);
create index join_request_attempts_created on public.join_request_attempts (created_at);

alter table public.join_request_attempts enable row level security;
revoke all on public.join_request_attempts from public, anon, authenticated, service_role;

---------------------------------------------------------------------------
-- 2. 通知
---------------------------------------------------------------------------

alter table public.notifications drop constraint notifications_type_check;
alter table public.notifications add constraint notifications_type_check check (type in (
  'wish_your_cook', 'continued_your_cook', 'comment', 'comment_reply', 'thread_reply', 'reaction', 'comment_reaction',
  'invitee_joined', 'friend_request', 'try_later_your_cook', 'adopted_your_cook', 'look_invite', 'feedback_reply',
  'system_alert', 'seasonal_draft', 'join_request'));

alter table public.user_settings drop constraint user_settings_notify_check;
alter table public.user_settings add constraint user_settings_notify_check check (extensions.jsonb_matches_schema('{
  "type": "object",
  "required": ["schemaVersion"],
  "additionalProperties": false,
  "properties": {
    "schemaVersion": { "const": 1 },
    "wish_your_cook": { "type": "boolean" },
    "continued_your_cook": { "type": "boolean" },
    "comment": { "type": "boolean" },
    "comment_reply": { "type": "boolean" },
    "reaction": { "type": "boolean" },
    "comment_reaction": { "type": "boolean" },
    "invitee_joined": { "type": "boolean" },
    "friend_request": { "type": "boolean" },
    "try_later_your_cook": { "type": "boolean" },
    "adopted_your_cook": { "type": "boolean" },
    "look_invite": { "type": "boolean" },
    "seasonal_card": { "type": "boolean" },
    "join_request": { "type": "boolean" }
  }
}'::json, notify));

---------------------------------------------------------------------------
-- 3. 訪客留名字
---------------------------------------------------------------------------

-- 回傳 'ok'、'not_found'（連結看不到，不說原因）、'limited'（送太多次，或這位作者沒處理的太多）。
-- 同一個名字重複送當作成功，不多一列、不再通知
create function public.submit_join_request(p_token text, p_name text, p_source_hash text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text := btrim(p_name);
  v_cook uuid;
  v_owner uuid;
begin
  if v_name is null or char_length(v_name) not between 1 and 20
     or p_source_hash is null or char_length(p_source_hash) not between 1 and 128 then
    raise exception 'invalid_argument' using errcode = '22023';
  end if;
  select x.cook_id, x.user_id into v_cook, v_owner from private.public_share_cook(p_token) x;
  if not found then
    return 'not_found';
  end if;

  -- 同一個來源、同一位作者同時送時排隊，免得超過上限
  perform pg_advisory_xact_lock(hashtextextended('join-source:' || p_source_hash, 0));
  if (select count(*) from public.join_request_attempts a
        where a.source_hash = p_source_hash and a.created_at > now() - interval '1 hour') >= 3
     or (select count(*) from public.join_request_attempts a
        where a.source_hash = p_source_hash and a.created_at > now() - interval '24 hours') >= 5 then
    return 'limited';
  end if;
  insert into public.join_request_attempts (source_hash) values (p_source_hash);

  perform pg_advisory_xact_lock(hashtextextended('join-owner:' || v_owner::text, 0));
  if exists (select 1 from public.join_requests r
              where r.owner_user_id = v_owner and r.status = 'pending' and btrim(r.name) = v_name) then
    return 'ok';
  end if;
  if (select count(*) from public.join_requests r
        where r.owner_user_id = v_owner and r.status = 'pending'
          and r.created_at > now() - interval '30 days') >= 20 then
    return 'limited';
  end if;
  insert into public.join_requests (owner_user_id, cook_id, name) values (v_owner, v_cook, v_name);

  -- 通知不寫對方填的名字；還沒讀過的合併成一則
  if private.notify_enabled(v_owner, 'join_request') then
    update public.notifications n set item_count = n.item_count + 1, updated_at = now()
      where n.user_id = v_owner and n.type = 'join_request' and n.read_at is null;
    if not found then
      insert into public.notifications (user_id, type, actor_ids, actor_count, item_count)
        values (v_owner, 'join_request', '{}', 0, 1);
    end if;
  end if;
  return 'ok';
end;
$$;
revoke execute on function public.submit_join_request(text, text, text) from public, anon, authenticated;
grant execute on function public.submit_join_request(text, text, text) to service_role;

---------------------------------------------------------------------------
-- 4. 作者：列出、產生邀請、略過
---------------------------------------------------------------------------

-- 還沒處理的，新的在前。cook_title 是空的＝那一筆已經刪掉了
create function public.my_join_requests()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
begin
  return coalesce((
    select jsonb_agg(
      jsonb_build_object('id', r.id, 'name', r.name, 'created_at', r.created_at, 'cook_title', c.title)
      order by r.created_at desc, r.id desc)
    from public.join_requests r
    left join public.cooks c on c.id = r.cook_id and c.deleted_at is null and c.purged_at is null
    where r.owner_user_id = v_user and r.status = 'pending' and r.created_at > now() - interval '30 days'
  ), '[]'::jsonb);
end;
$$;

-- 產生邀請：名額與全站人數的檢查就是 create_invite 那一套；失敗時整個交易退回，要求留著。
-- 重送（已經產生過、邀請還沒被用掉）回同一個
create function public.accept_join_request(p_id uuid, p_invite_id uuid)
returns table (invite_id uuid, token text, expires_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
  v_request public.join_requests;
  v_invite record;
begin
  select * into v_request from public.join_requests r
    where r.id = p_id and r.owner_user_id = v_user for update;
  if not found or v_request.status = 'dismissed' then
    raise exception 'join_request_not_found' using errcode = 'P0002';
  end if;
  if v_request.status = 'invited' then
    return query select i.id, i.token, i.expires_at from public.invites i
      where i.id = v_request.invite_id and i.status = 'pending';
    if not found then
      raise exception 'join_request_not_found' using errcode = 'P0002';
    end if;
    return;
  end if;

  select * into v_invite from public.create_invite(p_invite_id);
  update public.join_requests r set status = 'invited', invite_id = v_invite.invite_id where r.id = p_id;
  return query select v_invite.invite_id, v_invite.token, v_invite.expires_at;
end;
$$;

-- 略過：對方不會知道。重送算成功
create function public.dismiss_join_request(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
begin
  update public.join_requests r set status = 'dismissed'
    where r.id = p_id and r.owner_user_id = v_user and r.status in ('pending', 'dismissed');
  if not found then
    raise exception 'join_request_not_found' using errcode = 'P0002';
  end if;
end;
$$;

revoke execute on function public.my_join_requests() from public, anon, service_role;
revoke execute on function public.accept_join_request(uuid, uuid) from public, anon, service_role;
revoke execute on function public.dismiss_join_request(uuid) from public, anon, service_role;
grant execute on function public.my_join_requests() to authenticated;
grant execute on function public.accept_join_request(uuid, uuid) to authenticated;
grant execute on function public.dismiss_join_request(uuid) to authenticated;

---------------------------------------------------------------------------
-- 5. 我發出的邀請：從想加入產生的，多回對方填的名字（畫面寫「給阿明・還沒有人用」）
---------------------------------------------------------------------------

create or replace function public.my_invites()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_quota integer;
  v_used integer;
begin
  if not private.is_active_user() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select c.invite_quota into v_quota from public.app_config c;
  v_used := private.invite_quota_used(v_uid);
  return jsonb_build_object(
    'quota', v_quota,
    'remaining', greatest(v_quota - v_used, 0),
    'site_full', (select count(*) from public.user_profiles)
      + (select count(*) from public.invites i where i.status = 'pending' and i.expires_at > now())
      >= (select c.max_users from public.app_config c),
    'invites', coalesce((
      select jsonb_agg(
        case when i.status = 'pending' then
          jsonb_build_object('id', i.id, 'status', 'pending', 'created_at', i.created_at,
            'expires_at', i.expires_at, 'token', i.token,
            'join_name', (select r.name from public.join_requests r
                          where r.invite_id = i.id and r.owner_user_id = v_uid limit 1))
        else
          jsonb_build_object('id', i.id, 'status', 'accepted', 'created_at', i.created_at,
            'accepted_at', i.accepted_at, 'user_id', i.accepted_user_id,
            'display_name', idn.display_name,
            'blocked', i.accepted_user_id is not null and private.is_blocked(v_uid, i.accepted_user_id))
        end
        order by i.created_at, i.id)
      from public.invites i
      left join public.user_identities idn on idn.user_id = i.accepted_user_id
      where i.invited_by = v_uid and i.counts_toward_quota
        and (i.status = 'accepted' or (i.status = 'pending' and i.expires_at > now()))
    ), '[]'::jsonb)
  );
end;
$$;

---------------------------------------------------------------------------
-- 6. 產品事件與每日維護
---------------------------------------------------------------------------

create or replace function private.product_event_names()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['app.open', 'screen.view', 'cook.start', 'cook.photos_picked', 'cook.publish', 'cook.abandon', 'cook.draft_saved', 'cook.draft_published', 'cook.edited', 'cook.starred', 'cook.deleted', 'cook.restored', 'version.branched', 'link.pasted', 'share_in.received', 'wish.add', 'wish.cooked', 'wish.marked_done', 'wish.deleted', 'wish_collection.created', 'wish_collection.deleted', 'wish_collection.items_changed', 'friend.added', 'friend.muted', 'friend.removed', 'friend.blocked', 'friend.suggestion_dismissed', 'welcome.hidden', 'invite.created', 'invite.shared', 'invite_card.shown', 'invite_card.closed', 'prompt_card.shown', 'prompt_card.closed', 'social.reaction', 'social.comment', 'social.comment_deleted', 'social.reactors_opened', 'social.comment_reaction', 'notification.opened', 'push.ask', 'push.permission', 'push.toggled', 'push.open', 'feed.end_reached', 'feed.new_loaded', 'feed_recap.shown', 'feed_recap.opened', 'seasonal.shown', 'seasonal.opened', 'seasonal.past_opened', 'public_share.enabled', 'public_share.shared', 'public_share.stopped', 'join_request.handled', 'onboarding.step', 'footprint.shared', 'cook_card.shared', 'feedback.sent', 'settings.changed', 'error']
$$;

-- 想加入的要求 30 天後刪除（不管處理了沒）；限速的紀錄一天後刪除
create function private.purge_old_join_requests()
returns void
language sql
security definer
set search_path = ''
as $$
  delete from public.join_requests r where r.created_at < now() - interval '30 days';
  delete from public.join_request_attempts a where a.created_at < now() - interval '1 day';
$$;
revoke execute on function private.purge_old_join_requests() from public, anon, authenticated, service_role;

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
  -- 草稿與想做先處理：它們刪掉之後，參考的紀錄才可能真正刪除；匯總一定在刪除原始資料之前（產品事件、效能）
  foreach v_step in array array[
    'purge_old_error_logs', 'purge_old_ai_usage', 'purge_old_notifications',
    'purge_old_join_requests',
    'purge_stale_drafts',
    'purge_deleted_wish_collections', 'purge_deleted_wishes', 'purge_deleted_cooks', 'purge_unclaimed_accounts',
    'refresh_unmatched_dish_names', 'rollup_recent_product_metrics', 'purge_old_product_events',
    'rollup_perf_daily', 'purge_old_perf_samples',
    'purge_old_cron_runs'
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
