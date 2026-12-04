-- 通知紅點：進通知頁就消失
-- 1. user_settings 加「最後看通知頁的時間」（每個人自己的一列；不開放直接改，只能經 mark_notifications_seen）
-- 2. mark_notifications_seen：把自己的時間設成 now()
-- 3. has_unread_notifications：還沒讀、而且是上次看通知頁之後才新增或更新的通知（每則的 read_at 不變）

alter table public.user_settings add column notifications_seen_at timestamptz;

create function public.mark_notifications_seen()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
begin
  update public.user_settings set notifications_seen_at = now() where user_id = v_user;
end;
$$;

revoke execute on function public.mark_notifications_seen() from public, anon, service_role;
grant execute on function public.mark_notifications_seen() to authenticated;

create or replace function public.has_unread_notifications()
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
  v_seen timestamptz;
begin
  select s.notifications_seen_at into v_seen from public.user_settings s where s.user_id = v_user;
  return exists (
    select 1 from private.visible_notifications(v_user) n
    where n.read_at is null and (v_seen is null or n.updated_at > v_seen)
  );
end;
$$;
