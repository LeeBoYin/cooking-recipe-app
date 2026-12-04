-- 2-26 用 Google 的名字與大頭貼
--   1. complete_google_signup：名字取 Google 帳號的（full_name、name），超過 20 字取前 20 字，都沒有才用「我」
--   2. can_import_google_avatar：Edge Function google-avatar 下載大頭貼前的檢查
--      （還沒有大頭貼、剛註冊不久；已經註冊的帳號與換過大頭貼的人不補）
-- 結構沒有變動，只換函式內容；已經註冊的帳號不受影響。

-- 註冊完成：名字先用 Google 帳號的。App 沒傳名字（p_display_name 為 null）時才看 Google 的資料
create or replace function public.complete_google_signup(
  p_token text,
  p_display_name text default null,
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
  v_name text;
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

  -- 名字：App 傳的 → Google 的 full_name → name → 「我」（setup_new_user 會處理空白與預設）
  v_name := coalesce(
    nullif(btrim(p_display_name), ''),
    nullif(left(btrim(v_user.raw_user_meta_data ->> 'full_name'), 20), ''),
    nullif(left(btrim(v_user.raw_user_meta_data ->> 'name'), 20), ''),
    '我'
  );

  perform public.setup_new_user(v_uid, v_name, p_timezone);
  update public.user_profiles set invite_id = v_invite.id where user_id = v_uid;
  update public.entitlements set plan = v_invite.plan where user_id = v_uid;

  if v_invite.befriend_inviter
     and private.befriend_from_invite(v_invite.invited_by, v_uid) then
    perform private.create_welcome_post(v_uid, v_invite.invited_by);
  end if;
end;
$$;

-- google-avatar 下載大頭貼前問一次：本人、還沒有大頭貼、帳號是 30 分鐘內建立的才回 true。
-- 只在註冊完成後的新手引導用；之後想換大頭貼走「我」頁
create function public.can_import_google_avatar()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (select auth.uid()) is not null
    and private.is_active_user()
    and not exists (
      select 1 from public.photos ph
      where ph.owner_type = 'avatar' and ph.user_id = (select auth.uid())
    )
    and exists (
      select 1 from public.user_profiles p
      where p.user_id = (select auth.uid()) and p.created_at > now() - interval '30 minutes'
    );
$$;

revoke execute on function public.can_import_google_avatar() from public, anon;
grant execute on function public.can_import_google_avatar() to authenticated;
