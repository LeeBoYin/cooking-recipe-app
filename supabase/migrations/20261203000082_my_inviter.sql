-- 2-08 新手引導 ④「看看邀請你的人做了什麼」：我是被誰邀請的。
-- 只在邀請者現在還是我的好友（沒被刪、沒封鎖）時回一列；邀請者的紀錄由前端照一般的可見範圍讀。
create function public.my_inviter()
returns table (user_id uuid, display_name text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
begin
  return query
  select i.invited_by, idn.display_name
  from public.user_profiles up
  join public.invites i on i.id = up.invite_id
  join public.user_identities idn on idn.user_id = i.invited_by
  where up.user_id = v_user
    and i.invited_by is not null
    and private.is_friend(v_user, i.invited_by)
    and not private.is_blocked(v_user, i.invited_by);
end;
$$;
revoke execute on function public.my_inviter() from public, anon;
grant execute on function public.my_inviter() to authenticated;
