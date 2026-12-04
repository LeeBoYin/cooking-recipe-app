-- 2-17 好友代號與我發出的邀請（02 I、M；04 ADR-14、16；05 FriendCode、Invite；16 第三～六節）
--   1. 拿掉好友連結（資料表與四個函式）；friendships.via 的 friend_link 改成 friend_code
--   2. friend_codes、friend_code_lookups，以及 my_friend_code、regenerate_friend_code、
--      find_by_friend_code、send_friend_request_by_code
--   3. 邀請改存 token 本身（只有發的人讀得到）：還沒用的舊邀請沒有 token，整批撤銷（使用者已同意）
--   4. my_invites 回傳「我發出的邀請」的格子；已加入的格子即使封鎖了，名字與頭像照樣給
--   5. 事件白名單補 invite.shared

---------------------------------------------------------------------------
-- 1. 拿掉好友連結
---------------------------------------------------------------------------

drop function public.my_friend_link();
drop function public.regenerate_friend_link();
drop function public.friend_link_preview(text);
drop function public.accept_friend_link(text);
drop table public.friend_links;

alter table public.friendships drop constraint friendships_via_check;
update public.friendships set via = 'friend_code' where via = 'friend_link';
alter table public.friendships
  add constraint friendships_via_check check (via in ('invite', 'friend_code', 'suggestion'));

---------------------------------------------------------------------------
-- 2. 好友代號
---------------------------------------------------------------------------

-- 每人一組 6 碼代號：只有本人讀得到自己的那一列，別人只能經 find_by_friend_code 用完整的代號找到人。
-- 代號只能送出好友邀請，對方還要確認，所以存本身、不另外雜湊。
create table public.friend_codes (
  user_id uuid primary key references auth.users (id) on delete cascade,
  code text not null unique check (code ~ '^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger set_timestamps before update on public.friend_codes
  for each row execute function private.set_timestamps();

alter table public.friend_codes enable row level security;
revoke all on public.friend_codes from anon, authenticated, service_role;
grant select on public.friend_codes to authenticated;
create policy "本人讀自己的好友代號" on public.friend_codes for select to authenticated
  using (user_id = (select auth.uid()));

-- 查代號的紀錄：只用來限速，不存查的代號；App 完全讀不到
create table public.friend_code_lookups (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
create index friend_code_lookups_user_time on public.friend_code_lookups (user_id, created_at);

alter table public.friend_code_lookups enable row level security;
revoke all on public.friend_code_lookups from anon, authenticated, service_role;

-- 6 碼：不用 0、O、1、I、L（容易看錯）。用拒絕取樣，免得字元的機率不平均
create function private.new_friend_code()
returns text
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  v_code text := '';
  v_byte integer;
begin
  while char_length(v_code) < 6 loop
    v_byte := get_byte(extensions.gen_random_bytes(1), 0);
    if v_byte < 248 then -- 248 = 31 * 8，超過的丟掉
      v_code := v_code || substr(v_alphabet, (v_byte % 31) + 1, 1);
    end if;
  end loop;
  return v_code;
end;
$$;
revoke execute on function private.new_friend_code() from public, anon, authenticated, service_role;

-- 自己的好友代號；還沒有就產生，撞號就重抽
create function public.my_friend_code()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
  v_code text;
  v_try integer := 0;
begin
  select c.code into v_code from public.friend_codes c where c.user_id = v_user;
  while v_code is null loop
    v_try := v_try + 1;
    if v_try > 20 then
      raise exception 'friend_code_unavailable' using errcode = 'P0001';
    end if;
    begin
      -- 兩個裝置同時第一次打開：後到的沿用先建立的那一組
      insert into public.friend_codes (user_id, code) values (v_user, private.new_friend_code())
        on conflict (user_id) do nothing;
    exception when unique_violation then
      null; -- 代號和別人撞了，重抽
    end;
    select c.code into v_code from public.friend_codes c where c.user_id = v_user;
  end loop;
  return v_code;
end;
$$;

-- 重新產生：舊代號立刻失效。已經送出、還沒確認的邀請不受影響
create function public.regenerate_friend_code()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
  v_code text;
  v_try integer := 0;
begin
  loop
    v_try := v_try + 1;
    if v_try > 20 then
      raise exception 'friend_code_unavailable' using errcode = 'P0001';
    end if;
    v_code := private.new_friend_code();
    begin
      insert into public.friend_codes (user_id, code) values (v_user, v_code)
        on conflict (user_id) do update set code = excluded.code;
      return v_code;
    exception when unique_violation then
      null;
    end;
  end loop;
end;
$$;

-- 記一次查詢；每人每小時 20 次，超過回 false（超過的不再記）。順便清掉一天前的紀錄
create function private.consume_friend_code_lookup(p_user uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.friend_code_lookups l where l.created_at < now() - interval '1 day';
  -- 同一個人同時查時排隊，免得一起通過
  perform pg_advisory_xact_lock(hashtextextended('friend_code_lookup:' || p_user::text, 0));
  if (select count(*) from public.friend_code_lookups l
      where l.user_id = p_user and l.created_at > now() - interval '1 hour') >= 20 then
    return false;
  end if;
  insert into public.friend_code_lookups (user_id) values (p_user);
  return true;
end;
$$;
revoke execute on function private.consume_friend_code_lookup(uuid) from public, anon, authenticated, service_role;

-- 用完整的代號找人（去掉空白、轉大寫後完全相同才算）。代號不存在、已換新、對方停用、有封鎖，一律回 null，
-- 不讓人從結果猜出封鎖
create function private.resolve_friend_code(p_viewer uuid, p_code text)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_code text := upper(regexp_replace(coalesce(p_code, ''), '\s', '', 'g'));
  v_owner uuid;
begin
  if v_code !~ '^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$' then
    return null;
  end if;
  select c.user_id into v_owner from public.friend_codes c
    join public.user_profiles p on p.user_id = c.user_id
    where c.code = v_code and p.status = 'active';
  if v_owner is null or private.is_blocked(p_viewer, v_owner) then
    return null;
  end if;
  return v_owner;
end;
$$;
revoke execute on function private.resolve_friend_code(uuid, text) from public, anon, authenticated, service_role;

-- 用代號找人，給「加好友」頁用。回傳 result 與對方的 user_id、暱稱（not_found、rate_limited 不給）：
--   not_found（代號不存在、已換新、對方停用、有封鎖）、rate_limited（每人每小時 20 次）、self、
--   friends（已經是好友）、pending_sent（我已經送出邀請、等對方確認）、
--   pending_received（對方已經邀請過我：送出會直接成為好友）、ok
create function public.find_by_friend_code(p_code text)
returns table (result text, user_id uuid, display_name text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
  v_owner uuid;
  v_status text;
  v_requested_by uuid;
begin
  if not private.consume_friend_code_lookup(v_user) then
    return query select 'rate_limited'::text, null::uuid, null::text;
    return;
  end if;
  v_owner := private.resolve_friend_code(v_user, p_code);
  if v_owner is null then
    return query select 'not_found'::text, null::uuid, null::text;
    return;
  end if;
  if v_owner = v_user then
    return query select 'self'::text, v_owner, i.display_name from public.user_identities i where i.user_id = v_owner;
    return;
  end if;
  select f.status, f.requested_by into v_status, v_requested_by from public.friendships f
    where f.user_low_id = least(v_user, v_owner) and f.user_high_id = greatest(v_user, v_owner);
  return query
    select case
        when v_status = 'accepted' then 'friends'
        when v_status = 'pending' and v_requested_by = v_user then 'pending_sent'
        when v_status = 'pending' then 'pending_received'
        else 'ok'
      end,
      v_owner,
      i.display_name
    from public.user_identities i where i.user_id = v_owner;
end;
$$;

-- 用代號送好友邀請：伺服器端再查一次代號（不信任手機給的 user_id）。結果代碼：
--   requested（送出邀請，通知對方，等對方確認）、befriended（對方已經邀請過我，直接成為好友）、
--   already_friends、already_requested、self、not_found（不留下任何資料）、rate_limited。
-- 不受「30 天內被對方刪除過」的限制。也算一次查詢：免得繞過 find_by_friend_code 的限速來試代號
create function public.send_friend_request_by_code(p_code text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
  v_owner uuid;
begin
  if not private.consume_friend_code_lookup(v_user) then
    return 'rate_limited';
  end if;
  v_owner := private.resolve_friend_code(v_user, p_code);
  if v_owner is null then
    return 'not_found';
  end if;
  return private.request_friend(v_user, v_owner, 'friend_code');
end;
$$;

revoke execute on function
  public.my_friend_code(),
  public.regenerate_friend_code(),
  public.find_by_friend_code(text),
  public.send_friend_request_by_code(text)
  from public, anon, service_role;
grant execute on function
  public.my_friend_code(),
  public.regenerate_friend_code(),
  public.find_by_friend_code(text),
  public.send_friend_request_by_code(text)
  to authenticated;

---------------------------------------------------------------------------
-- 3. 邀請改存 token 本身
---------------------------------------------------------------------------

-- 現有還沒用的邀請沒有 token（原本只存雜湊），整批撤銷；已接受的不受影響
update public.invites set status = 'revoked', code_hash = null, code_expires_at = null where status = 'pending';

alter table public.invites add column token text unique check (token is null or char_length(token) >= 32);
alter table public.invites drop column token_hash;
-- 只有還沒用的邀請留著 token；接受或撤銷時清掉
alter table public.invites add constraint invites_token_only_pending check ((status = 'pending') = (token is not null));
comment on column public.invites.token is
  '邀請連結本身，只有發的人讀得到（經 my_invites）；accepted 或 revoked 後清掉';

-- 產生邀請：回傳邀請 ID 與連結用的 token，14 天有效。
-- 兩條路：登入的使用者（占自己的名額）；服務權限（後台的 admin 函式、scripts/create-invite.sh，不占名額）
create or replace function public.create_invite(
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
  insert into public.invites (id, note, plan, token, invited_by, counts_toward_quota, befriend_inviter, expires_at)
    values (
      p_id,
      case when v_user_path then null else nullif(btrim(p_note), '') end,
      case when v_user_path then 'free' else p_plan end,
      v_token,
      coalesce(v_caller, p_invited_by),
      v_user_path,
      case when v_user_path then true else coalesce(p_befriend_inviter, true) end,
      v_expires
    );
  return query select p_id, v_token, v_expires;
end;
$$;

create or replace function public.revoke_invite(p_invite_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_active_user() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  update public.invites i set status = 'revoked', token = null, code_hash = null, code_expires_at = null
    where i.id = p_invite_id and i.invited_by = (select auth.uid()) and i.status = 'pending';
  if not found then
    raise exception 'invite_not_usable' using errcode = 'P0001';
  end if;
end;
$$;

create or replace function public.admin_revoke_invite(p_admin uuid, p_invite_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.assert_admin(p_admin);
  update public.invites i set status = 'revoked', token = null, code_hash = null, code_expires_at = null
    where i.id = p_invite_id and i.status = 'pending';
  if not found then
    raise exception 'invite_not_usable' using errcode = 'P0001';
  end if;
  perform private.audit_admin(p_admin, 'invite.revoke', 'invite', p_invite_id::text);
end;
$$;

-- 後台重新產生連結：換新 token、舊連結與舊邀請碼同時失效、期限重新計 14 天
create or replace function public.admin_regenerate_invite(p_admin uuid, p_invite_id uuid)
returns table (invite_id uuid, token text, expires_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inv public.invites;
  v_token text := private.new_invite_token();
  v_expires timestamptz := now() + interval '14 days';
begin
  perform private.assert_admin(p_admin);
  select * into v_inv from public.invites i where i.id = p_invite_id for update;
  if not found or v_inv.status <> 'pending' then
    raise exception 'invite_not_usable' using errcode = 'P0001';
  end if;
  if v_inv.expires_at <= now() then
    perform private.assert_invite_capacity(p_invite_id);
  end if;

  update public.invites i
    set token = v_token, expires_at = v_expires, link_regenerated_at = now(),
        code_hash = null, code_expires_at = null
    where i.id = p_invite_id;
  perform private.audit_admin(p_admin, 'invite.regenerate', 'invite', p_invite_id::text);
  return query select p_invite_id, v_token, v_expires;
end;
$$;

-- 用 token 認領：改成直接比對 token，接受時清掉
create or replace function public.complete_google_signup(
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
    where i.token = coalesce(p_token, '')
      and i.status = 'pending' and i.expires_at > now()
    for update;
  if not found then
    raise exception 'invite_not_usable' using errcode = 'P0001';
  end if;

  update public.invites i
    set status = 'accepted', accepted_at = now(), accepted_user_id = v_uid, accepted_via = 'google',
        token = null, code_hash = null, code_expires_at = null
    where i.id = v_invite.id;

  perform public.setup_new_user(v_uid, p_display_name, p_timezone);
  update public.user_profiles set invite_id = v_invite.id where user_id = v_uid;
  update public.entitlements set plan = v_invite.plan where user_id = v_uid;

  if v_invite.befriend_inviter
     and private.befriend_from_invite(v_invite.invited_by, v_uid) then
    perform private.create_welcome_post(v_uid, v_invite.invited_by);
  end if;
end;
$$;

create or replace function public.befriend_via_invite(p_token text)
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
    where i.token = coalesce(p_token, '')
      and i.status = 'pending' and i.expires_at > now();
  if not found or v_invite.invited_by is null then
    return 'invalid';
  end if;
  return case when private.befriend_from_invite(v_invite.invited_by, v_uid) then 'befriended' else 'noop' end;
end;
$$;

-- 6 碼邀請碼兌換：token 現在存本身，直接把原本的連結 token 還給手機（不用換發）
create or replace function public.redeem_invite_code(p_source_hash text, p_code_hash text)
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

  select i.id, i.token into v_invite_id, v_token
    from public.invites i
    where i.code_hash = p_code_hash and i.code_expires_at > now()
      and i.status = 'pending' and i.expires_at > now()
    for update;
  if found then
    update public.invites i set code_hash = null, code_expires_at = null where i.id = v_invite_id;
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

---------------------------------------------------------------------------
-- 4. 我發出的邀請
---------------------------------------------------------------------------

-- 我邀請進來的人（已接受、占名額的邀請）。只用在大頭貼的讀取：自己邀請的紀錄，之後移除好友或封鎖了，
-- 格子上還是要顯示頭像（封鎖規則唯一的例外，04 ADR-16）
create function private.is_my_invitee(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.invites i
    where i.invited_by = (select auth.uid()) and i.counts_toward_quota
      and i.status = 'accepted' and i.accepted_user_id = p_user_id
  );
$$;
revoke execute on function private.is_my_invitee(uuid) from public, anon;
grant execute on function private.is_my_invitee(uuid) to authenticated;

drop policy "看得到身分的人可以讀頭像" on public.photos;
create policy "看得到身分的人可以讀頭像" on public.photos for select to authenticated
  using (private.can_see_identity(user_id) or private.is_my_invitee(user_id));

create or replace function private.can_access_photo_path(p_name text, p_write boolean)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uuid constant text := '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
  v_user text := split_part(p_name, '/', 2);
  v_is_avatar boolean := split_part(p_name, '/', 3) = 'avatar';
  v_file text := split_part(p_name, '/', 3);
begin
  if split_part(p_name, '/', 1) <> 'users' or v_user !~ ('^' || v_uuid || '$') then
    return false;
  end if;
  if v_is_avatar then
    -- users/{userId}/avatar/{照片ID}.webp：只有一個尺寸，沒有後綴
    if split_part(p_name, '/', 4) !~ ('^' || v_uuid || '\.webp$') or split_part(p_name, '/', 5) <> '' then
      return false;
    end if;
  elsif v_file !~ ('^' || v_uuid || '(_feed|_thumb)?\.webp$') or split_part(p_name, '/', 4) <> '' then
    return false;
  end if;
  if p_write then
    return private.is_active_user() and v_user::uuid = (select auth.uid());
  end if;
  return v_user::uuid = (select auth.uid())
    or (v_is_avatar and (private.can_see_identity(v_user::uuid) or private.is_my_invitee(v_user::uuid)))
    or (not v_is_avatar and exists (
      select 1 from public.photos p
      where p.id = substring(v_file from '^' || v_uuid)::uuid
        and p.user_id = v_user::uuid
        and p.owner_type = 'cook'
        and private.can_view_cook((select auth.uid()), p.owner_id)
    ));
end;
$$;

-- 「我發出的邀請」的格子：自己發的、占名額的邀請裡，還沒過期的待接受（附 token）與已接受
-- （加入的日期、對方的 user_id 與暱稱；彼此有封鎖時照樣給，另外回 blocked 讓畫面不能點開），依建立時間排序。
-- 過期和撤銷的不列（名額已經還回來了）。頭像用 user_id 另外讀。
-- site_full：全站額滿，這時就算還有名額也不能邀請。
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
            'expires_at', i.expires_at, 'token', i.token)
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
-- 5. 事件白名單補 invite.shared（和 packages/core 一致，有測試比對）
---------------------------------------------------------------------------

create or replace function private.product_event_names()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['app.open', 'screen.view', 'cook.start', 'cook.photos_picked', 'cook.publish', 'cook.abandon', 'cook.draft_saved', 'cook.draft_published', 'cook.edited', 'cook.starred', 'cook.deleted', 'cook.restored', 'version.branched', 'link.pasted', 'share_in.received', 'wish.add', 'wish.cooked', 'wish.deleted', 'friend.added', 'friend.muted', 'friend.removed', 'friend.blocked', 'friend.suggestion_dismissed', 'welcome.hidden', 'invite.created', 'invite.shared', 'social.reaction', 'social.comment', 'social.comment_deleted', 'notification.opened', 'feed.end_reached', 'feed.new_loaded', 'onboarding.step', 'settings.changed', 'error']
$$;
