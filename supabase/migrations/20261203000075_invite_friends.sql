-- 2-02 邀請朋友（02 M；04 ADR-14；05 Invite、AppConfig；16 第五、六節）。
-- 邀請連結不綁 email：誰拿到都能用 Google 帳號註冊；每人有固定的邀請名額（app_config.invite_quota，預設 5）。
-- 結構改動不相容舊的邀請，現有的邀請整批清掉（使用者已同意；已註冊的帳號不受影響）。

---------------------------------------------------------------------------
-- 1. 資料表
---------------------------------------------------------------------------

delete from public.invites;

alter table public.invites drop column email;
alter table public.invites add column counts_toward_quota boolean not null default true;
comment on column public.invites.counts_toward_quota is
  '使用者發的為 true（占發邀請的人的名額）；管理員在後台發的為 false';

-- 還沒用的邀請依發的人查，算名額用
create index invites_invited_by on public.invites (invited_by) where counts_toward_quota;

alter table public.app_config
  add column invite_quota integer not null default 5 check (invite_quota between 0 and 100);
comment on column public.app_config.invite_quota is '每人的邀請名額，所有人一起套用';

---------------------------------------------------------------------------
-- 2. 拿掉密碼註冊與重設密碼連結
---------------------------------------------------------------------------

drop function public.admin_create_reset_link(uuid, uuid, uuid);
drop function public.create_password_reset_link(uuid, uuid, uuid);
drop function public.claim_password_reset_link(text);
drop function public.release_password_reset_link(text);
drop table public.password_reset_links;
drop function public.complete_invite_signup(uuid, uuid, text, text);
drop function private.accept_invite(uuid, uuid, text, text, text);
drop function public.admin_update_invite_email(uuid, uuid, text);

---------------------------------------------------------------------------
-- 3. 名額與好友的共用函式
---------------------------------------------------------------------------

-- 某人已經占用的名額：自己發的、占名額的邀請裡，已接受加上還沒過期的待接受
create function private.invite_quota_used(p_user uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::integer from public.invites i
  where i.invited_by = p_user and i.counts_toward_quota
    and (i.status = 'accepted' or (i.status = 'pending' and i.expires_at > now()));
$$;
revoke execute on function private.invite_quota_used(uuid) from public, anon, authenticated;

-- 憑邀請讓兩人成為好友，並通知邀請者。兩人之間有封鎖、或自己邀自己，什麼都不做。
-- 回傳是不是新成為好友（已經是好友也算否，不重複通知）。
create function private.befriend_from_invite(p_inviter uuid, p_user uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_low uuid := least(p_inviter, p_user);
  v_high uuid := greatest(p_inviter, p_user);
  v_status text;
begin
  if p_inviter is null or p_user is null or p_inviter = p_user or private.is_blocked(p_inviter, p_user) then
    return false;
  end if;
  select f.status into v_status from public.friendships f
    where f.user_low_id = v_low and f.user_high_id = v_high for update;
  if v_status = 'accepted' then
    return false;
  elsif v_status = 'pending' then
    update public.friendships f set status = 'accepted', accepted_at = now(), via = 'invite'
      where f.user_low_id = v_low and f.user_high_id = v_high;
  else
    insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at)
      values (v_low, v_high, 'accepted', p_inviter, 'invite', now());
  end if;
  insert into public.notifications (user_id, type, actor_ids) values (p_inviter, 'invitee_joined', array[p_user]);
  return true;
end;
$$;
revoke execute on function private.befriend_from_invite(uuid, uuid) from public, anon, authenticated;

create function private.hash_invite_token(p_token text)
returns text
language sql
immutable
set search_path = ''
as $$
  select encode(extensions.digest(p_token, 'sha256'), 'hex');
$$;
revoke execute on function private.hash_invite_token(text) from public, anon, authenticated;

create function private.new_invite_token()
returns text
language sql
volatile
set search_path = ''
as $$
  select translate(rtrim(encode(extensions.gen_random_bytes(32), 'base64'), '='), '+/', '-_');
$$;
revoke execute on function private.new_invite_token() from public, anon, authenticated;

---------------------------------------------------------------------------
-- 4. 產生、撤銷、查看自己的邀請
---------------------------------------------------------------------------

drop function public.admin_create_invite(uuid, uuid, text, text, text, boolean);
drop function public.create_invite(uuid, text, text, text, boolean, uuid);

-- 產生邀請，回傳邀請 ID 與原始連結用的 token（只此一次，資料庫只存雜湊），14 天有效。
-- 兩條路：
-- - 登入的使用者：必須是啟用中的帳號；占自己的名額（用完回 invite_quota_used）；備註、方案、好友旗標一律用預設值。
-- - 服務權限（沒有登入身分：後台的 admin 函式、本機的 scripts/create-invite.sh）：不占名額，可以寫備註、選方案。
-- 兩條都檢查人數上限（額滿回 invite_capacity）。
create function public.create_invite(
  p_id uuid,
  p_note text default null,
  p_plan text default 'free',
  p_befriend_inviter boolean default true,
  p_invited_by uuid default null
)
returns table (invite_id uuid, token text, expires_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_caller uuid := (select auth.uid());
  v_user_path boolean := v_caller is not null;
  v_token text;
  v_expires timestamptz := now() + interval '14 days';
begin
  if v_user_path then
    if not private.is_active_user() then
      raise exception 'forbidden' using errcode = '42501';
    end if;
    -- 同一個人同時產生時排隊，免得超過名額
    perform 1 from public.user_profiles p where p.user_id = v_caller for update;
    if private.invite_quota_used(v_caller) >= (select c.invite_quota from public.app_config c) then
      raise exception 'invite_quota_used' using errcode = 'P0001';
    end if;
  elsif p_plan not in ('free', 'plus') then
    raise exception 'invalid_invite_input' using errcode = '22023';
  end if;

  perform private.assert_invite_capacity();

  v_token := private.new_invite_token();
  insert into public.invites (id, note, plan, token_hash, invited_by, counts_toward_quota, befriend_inviter, expires_at)
    values (
      p_id,
      case when v_user_path then null else nullif(btrim(p_note), '') end,
      case when v_user_path then 'free' else p_plan end,
      private.hash_invite_token(v_token),
      coalesce(v_caller, p_invited_by),
      v_user_path,
      case when v_user_path then true else coalesce(p_befriend_inviter, true) end,
      v_expires
    );
  return query select p_id, v_token, v_expires;
end;
$$;
revoke execute on function public.create_invite(uuid, text, text, boolean, uuid) from public, anon;
grant execute on function public.create_invite(uuid, text, text, boolean, uuid) to authenticated, service_role;

-- 撤銷自己發出去、還沒用的邀請；名額還回來
create function public.revoke_invite(p_invite_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_active_user() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  update public.invites i set status = 'revoked', code_hash = null, code_expires_at = null
    where i.id = p_invite_id and i.invited_by = (select auth.uid()) and i.status = 'pending';
  if not found then
    raise exception 'invite_not_usable' using errcode = 'P0001';
  end if;
end;
$$;
revoke execute on function public.revoke_invite(uuid) from public, anon;
grant execute on function public.revoke_invite(uuid) to authenticated;

-- 自己發出去、還沒過期的待接受邀請（不含 token）與名額。site_full：全站額滿，這時就算還有名額也不能邀請。
create function public.my_invites()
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
      select jsonb_agg(jsonb_build_object('id', i.id, 'created_at', i.created_at, 'expires_at', i.expires_at)
        order by i.created_at desc)
      from public.invites i
      where i.invited_by = v_uid and i.counts_toward_quota and i.status = 'pending' and i.expires_at > now()
    ), '[]'::jsonb)
  );
end;
$$;
revoke execute on function public.my_invites() from public, anon;
grant execute on function public.my_invites() to authenticated;

---------------------------------------------------------------------------
-- 5. 認領邀請：Google 註冊與已經有帳號的人
---------------------------------------------------------------------------

-- Google 登入成功後（第一次登入）由 App 呼叫：憑邀請連結的 token 認領邀請、建立註冊資料、
-- 和邀請者成為好友（旗標為真時），同一個交易。已經註冊過的人不認領，直接回傳（連結改走 befriend_via_invite）。
-- 不信任手機送來的 email：一律讀 auth.users，且要是 Google 已驗證的。
drop function public.complete_google_signup(text, text);
create function public.complete_google_signup(
  p_token text,
  p_display_name text default '我',
  p_timezone text default 'Asia/Taipei'
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_user auth.users;
  v_invite public.invites;
begin
  if v_uid is null then
    raise exception 'unauthenticated' using errcode = '42501';
  end if;

  if exists (select 1 from public.user_profiles p where p.user_id = v_uid) then
    return;
  end if;

  select * into v_user from auth.users u where u.id = v_uid;
  if not found
     or coalesce(v_user.raw_app_meta_data -> 'providers', '[]'::jsonb) ? 'google' is not true
     or v_user.email_confirmed_at is null then
    raise exception 'not_google_user' using errcode = '42501';
  end if;

  select * into v_invite from public.invites i
    where i.token_hash = private.hash_invite_token(coalesce(p_token, ''))
      and i.status = 'pending' and i.expires_at > now()
    for update;
  if not found then
    raise exception 'invite_not_usable' using errcode = 'P0001';
  end if;

  update public.invites i
    set status = 'accepted', accepted_at = now(), accepted_user_id = v_uid, accepted_via = 'google',
        code_hash = null, code_expires_at = null
    where i.id = v_invite.id;

  perform public.setup_new_user(v_uid, p_display_name, p_timezone);
  update public.user_profiles set invite_id = v_invite.id where user_id = v_uid;
  update public.entitlements set plan = v_invite.plan where user_id = v_uid;

  if v_invite.befriend_inviter then
    perform private.befriend_from_invite(v_invite.invited_by, v_uid);
  end if;
end;
$$;
revoke execute on function public.complete_google_signup(text, text, text) from public, anon;
grant execute on function public.complete_google_signup(text, text, text) to authenticated;

-- 已經有帳號的人打開邀請連結：token 有效時直接和邀請者成為好友，通知邀請者；
-- 不用掉連結、不占名額。回傳：befriended（新成為好友）、noop（已經是好友、有封鎖、自己的連結，
-- 不讓對方從結果猜出封鎖）、invalid（連結無效、過期或撤銷）。
create function public.befriend_via_invite(p_token text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_invite public.invites;
begin
  if not private.is_active_user() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select * into v_invite from public.invites i
    where i.token_hash = private.hash_invite_token(coalesce(p_token, ''))
      and i.status = 'pending' and i.expires_at > now();
  if not found or v_invite.invited_by is null then
    return 'invalid';
  end if;
  return case when private.befriend_from_invite(v_invite.invited_by, v_uid) then 'befriended' else 'noop' end;
end;
$$;
revoke execute on function public.befriend_via_invite(text) from public, anon;
grant execute on function public.befriend_via_invite(text) to authenticated;

---------------------------------------------------------------------------
-- 6. 6 碼邀請碼（iPhone 先安裝再註冊）：不再回 email；兌換成功時換一個新連結 token 給手機
---------------------------------------------------------------------------

-- 資料庫只存 token 的雜湊，沒辦法把原本的 token 還給手機，所以兌換成功時產生一個新的 token
-- （舊連結同時失效、期限不變、邀請碼用掉）。
drop function public.redeem_invite_code(text, text);
create function public.redeem_invite_code(p_source_hash text, p_code_hash text)
returns table (result text, invite_id uuid, token text, locked_until timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_attempt public.invite_code_attempts;
  v_invite_id uuid;
  v_token text;
  v_count integer;
begin
  insert into public.invite_code_attempts (source_hash) values (p_source_hash) on conflict do nothing;
  select * into v_attempt from public.invite_code_attempts a where a.source_hash = p_source_hash for update;

  if v_attempt.locked_until is not null and v_attempt.locked_until > now() then
    return query select 'locked'::text, null::uuid, null::text, v_attempt.locked_until;
    return;
  end if;

  select i.id into v_invite_id
    from public.invites i
    where i.code_hash = p_code_hash and i.code_expires_at > now()
      and i.status = 'pending' and i.expires_at > now()
    for update;
  if found then
    v_token := private.new_invite_token();
    update public.invites i
      set token_hash = private.hash_invite_token(v_token), code_hash = null, code_expires_at = null
      where i.id = v_invite_id;
    return query select 'ok'::text, v_invite_id, v_token, null::timestamptz;
    return;
  end if;

  -- 上一輪的失敗超過 15 分鐘就重新計
  v_count := case
    when v_attempt.last_failed_at is null or v_attempt.last_failed_at < now() - interval '15 minutes' then 1
    else v_attempt.failed_count + 1
  end;
  update public.invite_code_attempts a
    set failed_count = v_count,
        last_failed_at = now(),
        locked_until = case when v_count >= 5 then now() + interval '15 minutes' end
    where a.source_hash = p_source_hash
    returning a.locked_until into v_attempt.locked_until;
  return query select
    case when v_attempt.locked_until is not null then 'locked' else 'invalid' end,
    null::uuid, null::text, v_attempt.locked_until;
end;
$$;
revoke execute on function public.redeem_invite_code(text, text) from public, anon, authenticated;
grant execute on function public.redeem_invite_code(text, text) to service_role;

---------------------------------------------------------------------------
-- 7. Auth「建立使用者前」hook：Google 一律放行，公開的密碼註冊照舊擋下
---------------------------------------------------------------------------

-- 邀請連結的 token 不在 hook 的輸入裡，所以認領在登入後由 complete_google_signup 做；
-- 沒認領到邀請的帳號沒有註冊資料，is_active_user() 為假，讀寫不到任何資料，每日維護會刪掉。
create or replace function public.hook_before_user_created(event jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if event #>> '{user,app_metadata,provider}' = 'email'
     and event #>> '{user,app_metadata,invite_signup}' is distinct from 'true' then
    return jsonb_build_object('error', jsonb_build_object('http_code', 403, 'message', 'signup_requires_invite'));
  end if;
  return '{}'::jsonb;
end;
$$;

---------------------------------------------------------------------------
-- 8. 後台：邀請清單、使用者清單、系統設定
---------------------------------------------------------------------------

create or replace function public.admin_list_invites(p_admin uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.assert_admin(p_admin);
  return coalesce((
    select jsonb_agg(row order by (row ->> 'created_at') desc)
    from (
      select jsonb_build_object(
        'id', i.id,
        'note', i.note,
        'plan', i.plan,
        'state', case when i.status = 'pending' and i.expires_at <= now() then 'expired' else i.status end,
        'befriend_inviter', i.befriend_inviter,
        'counts_toward_quota', i.counts_toward_quota,
        'inviter_name', idn.display_name,
        'expires_at', i.expires_at,
        'created_at', i.created_at,
        'accepted_at', i.accepted_at
      ) as row
      from public.invites i
      left join public.user_identities idn on idn.user_id = i.invited_by
    ) t
  ), '[]'::jsonb);
end;
$$;

create function public.admin_create_invite(
  p_admin uuid,
  p_id uuid,
  p_note text default null,
  p_plan text default 'free',
  p_befriend_inviter boolean default true
)
returns table (invite_id uuid, token text, expires_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row record;
begin
  perform private.assert_admin(p_admin);
  select * into v_row from public.create_invite(p_id, p_note, p_plan, p_befriend_inviter, p_admin);
  perform private.audit_admin(p_admin, 'invite.send', 'invite', p_id::text,
    jsonb_build_object('plan', p_plan, 'befriend_inviter', p_befriend_inviter));
  return query select v_row.invite_id, v_row.token, v_row.expires_at;
end;
$$;
revoke execute on function public.admin_create_invite(uuid, uuid, text, text, boolean) from public, anon, authenticated;
grant execute on function public.admin_create_invite(uuid, uuid, text, text, boolean) to service_role;

create or replace function public.admin_list_users(p_admin uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_quota integer := (select c.invite_quota from public.app_config c);
begin
  perform private.assert_admin(p_admin);
  return coalesce((
    select jsonb_agg(row order by (row ->> 'created_at') desc)
    from (
      select jsonb_build_object(
        'user_id', p.user_id,
        'email', u.email,
        'display_name', i.display_name,
        'role', p.role,
        'status', p.status,
        'plan', coalesce(e.plan, 'free'),
        'ai_paused', p.ai_paused,
        'fair_use_override', e.fair_use_override,
        'created_at', p.created_at,
        'last_active_at', greatest(p.last_active_at, u.last_sign_in_at),
        'accepted_via', inv.accepted_via,
        'invite_remaining', greatest(v_quota - private.invite_quota_used(p.user_id), 0)
      ) as row
      from public.user_profiles p
      join auth.users u on u.id = p.user_id
      left join public.user_identities i on i.user_id = p.user_id
      left join public.invites inv on inv.id = p.invite_id
      left join public.entitlements e on e.user_id = p.user_id
    ) t
  ), '[]'::jsonb);
end;
$$;

create or replace function public.admin_get_config(p_admin uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.assert_admin(p_admin);
  return (
    select jsonb_build_object(
      'max_users', c.max_users,
      'invite_quota', c.invite_quota,
      'soft_delete_retention_days', c.soft_delete_retention_days,
      'ai_enabled', c.ai_enabled,
      'ai_monthly_budget_usd', c.ai_monthly_budget_usd,
      'registered_count', (select count(*) from public.user_profiles),
      'pending_invite_count', (select count(*) from public.invites i where i.status = 'pending' and i.expires_at > now())
    )
    from public.app_config c
  );
end;
$$;

drop function public.admin_update_config(uuid, integer, integer, boolean, numeric);
create function public.admin_update_config(
  p_admin uuid,
  p_max_users integer default null,
  p_soft_delete_retention_days integer default null,
  p_ai_enabled boolean default null,
  p_ai_monthly_budget_usd numeric default null,
  p_invite_quota integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old public.app_config;
  v_new public.app_config;
begin
  perform private.assert_admin(p_admin);
  if (p_max_users is not null and p_max_users not between 1 and 1000)
     or (p_soft_delete_retention_days is not null and p_soft_delete_retention_days not between 1 and 365)
     or (p_ai_monthly_budget_usd is not null and p_ai_monthly_budget_usd not between 0 and 10000)
     or (p_invite_quota is not null and p_invite_quota not between 0 and 100) then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  select * into v_old from public.app_config c where c.id for update;
  update public.app_config c
    set max_users = coalesce(p_max_users, c.max_users),
        soft_delete_retention_days = coalesce(p_soft_delete_retention_days, c.soft_delete_retention_days),
        ai_enabled = coalesce(p_ai_enabled, c.ai_enabled),
        ai_monthly_budget_usd = coalesce(p_ai_monthly_budget_usd, c.ai_monthly_budget_usd),
        invite_quota = coalesce(p_invite_quota, c.invite_quota)
    where c.id
    returning * into v_new;
  perform private.audit_admin(p_admin, 'config.update', 'app_config', null, jsonb_build_object(
    'before', jsonb_build_object('max_users', v_old.max_users, 'invite_quota', v_old.invite_quota,
      'soft_delete_retention_days', v_old.soft_delete_retention_days,
      'ai_enabled', v_old.ai_enabled, 'ai_monthly_budget_usd', v_old.ai_monthly_budget_usd),
    'after', jsonb_build_object('max_users', v_new.max_users, 'invite_quota', v_new.invite_quota,
      'soft_delete_retention_days', v_new.soft_delete_retention_days,
      'ai_enabled', v_new.ai_enabled, 'ai_monthly_budget_usd', v_new.ai_monthly_budget_usd)
  ));
  return jsonb_build_object('max_users', v_new.max_users, 'invite_quota', v_new.invite_quota,
    'soft_delete_retention_days', v_new.soft_delete_retention_days,
    'ai_enabled', v_new.ai_enabled, 'ai_monthly_budget_usd', v_new.ai_monthly_budget_usd);
end;
$$;
revoke execute on function public.admin_update_config(uuid, integer, integer, boolean, numeric, integer) from public, anon, authenticated;
grant execute on function public.admin_update_config(uuid, integer, integer, boolean, numeric, integer) to service_role;

-- create or replace 不改權限，這裡再確認一次
revoke execute on function public.admin_list_users(uuid) from public, anon, authenticated;
grant execute on function public.admin_list_users(uuid) to service_role;
revoke execute on function public.admin_list_invites(uuid) from public, anon, authenticated;
grant execute on function public.admin_list_invites(uuid) to service_role;
revoke execute on function public.admin_get_config(uuid) from public, anon, authenticated;
grant execute on function public.admin_get_config(uuid) to service_role;

---------------------------------------------------------------------------
-- 9. 每日維護：刪掉沒認領到邀請的 Google 帳號
---------------------------------------------------------------------------

-- Google 登入建立了帳號、但 24 小時內沒有註冊資料（沒有認領到邀請）的，刪掉。
-- 只處理 Google 帳號：第一個管理員等密碼帳號要先在 Dashboard 建立，再執行 init_first_admin。
create function private.purge_unclaimed_accounts()
returns void
language sql
security definer
set search_path = ''
as $$
  delete from auth.users u
  where u.created_at < now() - interval '24 hours'
    and coalesce(u.raw_app_meta_data -> 'providers', '[]'::jsonb) ? 'google'
    and not exists (select 1 from public.user_profiles p where p.user_id = u.id);
$$;
revoke execute on function private.purge_unclaimed_accounts() from public, anon, authenticated, service_role;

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
  -- 想做先處理：到期被刪掉之後，它參考的紀錄才可能真正刪除
  foreach v_step in array array[
    'purge_old_error_logs', 'purge_old_ai_usage', 'purge_old_notifications',
    'purge_deleted_wishes', 'purge_deleted_cooks', 'purge_unclaimed_accounts'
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
