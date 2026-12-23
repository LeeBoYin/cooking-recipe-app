-- 2-129 好友邀請也看得到共同好友；共同好友的名字照「和我有幾位共同好友」排（02 I）
-- 好友邀請、可能認識的人、個人小卡共用同一套規則，寫在 private.mutual_friends。

-- 我和每一個人的共同好友：最多兩位（ID 給小頭像用，和名字的順序相同），加上還有沒有更多（人數不給畫面）。
-- 停用的、和任一方有封鎖的不列；沒有可以列的人就沒有那一列。
-- 順序：和我有最多共同好友的在前（最能代表我認識的那個圈子），一樣多時照暱稱。
-- 只替真的是共同好友的人算數量，p_others 是空的時候幾乎不花時間（好友邀請每分鐘查一次）。
create function private.mutual_friends(p_viewer uuid, p_others uuid[])
returns table (other_id uuid, mutual_ids uuid[], mutual_names text[], more_mutuals boolean)
language sql stable security definer set search_path = '' as $$
  with pairs as materialized (
    select o.id as other_id, mf.id as mutual_id
    from (select distinct x from unnest(p_others) x) o(id)
    cross join lateral private.friend_ids(o.id) mf(id)
    where private.is_friend(p_viewer, mf.id)
      and not private.is_blocked(p_viewer, mf.id)
      and not private.is_blocked(o.id, mf.id)
      and exists (select 1 from public.user_profiles up where up.user_id = mf.id and up.status = 'active')
  ),
  ranked as materialized (
    select m.mutual_id,
           (select count(*)
            from private.friend_ids(m.mutual_id) ff(id)
            where ff.id in (select private.friend_ids(p_viewer))) as shared
    from (select distinct p.mutual_id from pairs p) m
  )
  select p.other_id,
         (array_agg(i.user_id order by r.shared desc, i.display_name, i.user_id))[1:2],
         (array_agg(i.display_name order by r.shared desc, i.display_name, i.user_id))[1:2],
         count(*) > 2
  from pairs p
  join ranked r on r.mutual_id = p.mutual_id
  join public.user_identities i on i.user_id = p.mutual_id
  group by p.other_id;
$$;
revoke execute on function private.mutual_friends(uuid, uuid[]) from public, anon, authenticated;

-- 收到的好友邀請：多三個欄位（回傳的欄位變了，要先刪掉再建）。沒有共同好友時是空的陣列
drop function public.my_friend_requests();
create function public.my_friend_requests()
returns table (friendship_id uuid, user_id uuid, display_name text, created_at timestamptz, mutual_names text[], more_mutuals boolean, mutual_ids uuid[])
language plpgsql stable security definer set search_path = '' as $$
declare
  v_user uuid := private.require_active_user();
begin
  return query
  with req as materialized (
    select f.id, f.requested_by, f.created_at
    from public.friendships f
    where f.status = 'pending'
      and f.requested_by <> v_user
      and v_user in (f.user_low_id, f.user_high_id)
      and not private.is_blocked(v_user, f.requested_by)
  )
  select r.id, r.requested_by, i.display_name, r.created_at,
         coalesce(m.mutual_names, '{}'::text[]), coalesce(m.more_mutuals, false), coalesce(m.mutual_ids, '{}'::uuid[])
  from req r
  join public.user_identities i on i.user_id = r.requested_by
  left join private.mutual_friends(v_user, (select array_agg(q.requested_by) from req q)) m on m.other_id = r.requested_by
  order by r.created_at desc, r.id desc;
end;
$$;
revoke execute on function public.my_friend_requests() from public, anon, service_role;
grant execute on function public.my_friend_requests() to authenticated;

create or replace function public.mutual_friends_preview(p_user_id uuid)
returns table (mutual_names text[], more_mutuals boolean)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_user uuid := private.require_active_user();
begin
  -- is_friend_of_friend 已經排除自己、好友、彼此封鎖
  if not private.is_friend_of_friend(v_user, p_user_id)
     or not exists (select 1 from public.user_profiles p where p.user_id = p_user_id and p.status = 'active') then
    return;
  end if;

  return query
  select m.mutual_names, m.more_mutuals from private.mutual_friends(v_user, array[p_user_id]) m;
end;
$$;

-- 先挑出最多 10 位，再替他們找名字。停用的共同好友不算進「至少 2 位」，和名字的規則一致。
-- 多回傳 mutual_ids，所以先刪掉再建
drop function public.friend_suggestions();
create function public.friend_suggestions()
returns table (user_id uuid, display_name text, mutual_names text[], more_mutuals boolean, mutual_ids uuid[])
language plpgsql stable security definer set search_path = '' as $$
declare
  v_user uuid := private.require_active_user();
begin
  -- 自己不想看
  if not coalesce((select s.show_suggestions from public.user_settings s where s.user_id = v_user), true) then
    return;
  end if;

  return query
  with pairs as (
    select mf.friend_id as mutual_id,
           case when f.user_low_id = mf.friend_id then f.user_high_id else f.user_low_id end as cand_id
    from private.friend_ids(v_user) mf(friend_id)
    join public.user_profiles mp on mp.user_id = mf.friend_id and mp.status = 'active'
    join public.friendships f
      on f.status = 'accepted' and mf.friend_id in (f.user_low_id, f.user_high_id)
  ),
  picked as materialized (
    select p.cand_id, count(*) as n
    from pairs p
    where p.cand_id <> v_user
      and not exists (
        select 1 from public.friendships f
        where f.user_low_id = least(v_user, p.cand_id) and f.user_high_id = greatest(v_user, p.cand_id)
      )
      and not private.is_blocked(v_user, p.cand_id)
      and not exists (
        select 1 from public.friend_suggestion_dismissals d
        where d.user_id = v_user and d.dismissed_user_id = p.cand_id
      )
      and not exists (
        select 1 from public.friend_request_declines d
        where d.requester_id = v_user and d.target_id = p.cand_id and d.declined_at > now() - interval '30 days'
      )
      and exists (select 1 from public.user_profiles up where up.user_id = p.cand_id and up.status = 'active')
      -- 對方不想被列進別人的「可能認識的人」
      and coalesce((select s.suggest_me from public.user_settings s where s.user_id = p.cand_id), true)
    group by p.cand_id
    -- 至少 2 位共同好友：只有 1 位時，多半只是「某位朋友認識很多人」
    having count(*) >= 2
    order by count(*) desc, p.cand_id
    limit 10
  )
  select k.cand_id, ci.display_name, m.mutual_names, m.more_mutuals, m.mutual_ids
  from picked k
  join public.user_identities ci on ci.user_id = k.cand_id
  join private.mutual_friends(v_user, (select array_agg(q.cand_id) from picked q)) m on m.other_id = k.cand_id
  order by k.n desc, k.cand_id;
end;
$$;
revoke execute on function public.friend_suggestions() from public, anon, service_role;
grant execute on function public.friend_suggestions() to authenticated;

-- 送出的邀請：也多三個欄位。被刪除後繼續列的那 30 天，共同好友照常顯示，看不出被拒絕
drop function public.my_sent_friend_requests();
create function public.my_sent_friend_requests()
returns table (user_id uuid, display_name text, created_at timestamptz, mutual_names text[], more_mutuals boolean, mutual_ids uuid[])
language plpgsql stable security definer set search_path = '' as $$
declare
  v_user uuid := private.require_active_user();
begin
  return query
  with sent as materialized (
    select distinct on (x.other_id) x.other_id, x.requested_at
    from (
      select case when f.user_low_id = v_user then f.user_high_id else f.user_low_id end as other_id,
             f.created_at as requested_at, 0 as source
        from public.friendships f
        where f.status = 'pending' and f.requested_by = v_user
      union all
      select w.target_id, w.requested_at, 1
        from public.friend_request_waiting w
        where w.requester_id = v_user and w.expires_at > now()
    ) x
    where not private.is_blocked(v_user, x.other_id)
    order by x.other_id, x.source
  )
  select t.other_id, i.display_name, t.requested_at,
         coalesce(m.mutual_names, '{}'::text[]), coalesce(m.more_mutuals, false), coalesce(m.mutual_ids, '{}'::uuid[])
  from sent t
  join public.user_identities i on i.user_id = t.other_id
  left join private.mutual_friends(v_user, (select array_agg(q.other_id) from sent q)) m on m.other_id = t.other_id
  order by t.requested_at desc, t.other_id;
end;
$$;
revoke execute on function public.my_sent_friend_requests() from public, anon, service_role;
grant execute on function public.my_sent_friend_requests() to authenticated;
