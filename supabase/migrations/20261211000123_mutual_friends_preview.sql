-- 2-39 個人小卡的「阿美、阿華的朋友」（02 I〈朋友的頁面〉、16 社群）。不動資料表。
-- 規則照 friend_suggestions：最多兩位共同好友的暱稱，加上還有沒有更多（不給人數）。
-- 只對朋友的朋友回：好友、自己、彼此有封鎖、對方帳號停用、沒有可以列的共同好友，都回零列。

create function public.mutual_friends_preview(p_user_id uuid)
returns table (mutual_names text[], more_mutuals boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
begin
  -- is_friend_of_friend 已經排除自己、好友、彼此封鎖
  if not private.is_friend_of_friend(v_user, p_user_id)
     or not exists (select 1 from public.user_profiles p where p.user_id = p_user_id and p.status = 'active') then
    return;
  end if;

  return query
  select (array_agg(i.display_name order by i.display_name, i.user_id))[1:2], count(*) > 2
  from private.friend_ids(v_user) mf(friend_id)
  join public.user_identities i on i.user_id = mf.friend_id
  join public.user_profiles up on up.user_id = mf.friend_id and up.status = 'active'
  where private.is_friend(mf.friend_id, p_user_id)
    and not private.is_blocked(v_user, mf.friend_id)
    and not private.is_blocked(p_user_id, mf.friend_id)
  having count(*) > 0;
end;
$$;
revoke execute on function public.mutual_friends_preview(uuid) from public, anon, service_role;
grant execute on function public.mutual_friends_preview(uuid) to authenticated;
