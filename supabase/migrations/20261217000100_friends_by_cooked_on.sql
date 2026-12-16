-- 2-84 好友清單照做菜的日期排序：最近做過菜的朋友在最上面，沒有看得到的紀錄的排最後（照加好友的時間）。
-- 「最近做的一道菜」改用同一套規則（做的日期，不是發佈時間）。回傳欄位不變。

create index cooks_user_cooked on public.cooks (user_id, cooked_on desc, published_at desc, id desc)
  where status = 'published' and deleted_at is null;

create or replace function public.my_friends()
returns table (friend_id uuid, display_name text, muted boolean, latest_cook_title text, look_muted boolean, avatar_path text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
begin
  return query
  with fr as (
    select case when f.user_low_id = v_user then f.user_high_id else f.user_low_id end as friend_id,
           f.accepted_at
    from public.friendships f
    where f.status = 'accepted' and v_user in (f.user_low_id, f.user_high_id)
  ),
  pm as materialized (
    select private.avatar_map(coalesce((select array_agg(fr.friend_id) from fr), '{}')) as m
  )
  select
    fr.friend_id,
    i.display_name,
    coalesce(p.mute_feed, false),
    lc.title,
    coalesce(p.mute_look_invites, false),
    pm.m ->> fr.friend_id::text
  from fr
  cross join pm
  join public.user_identities i on i.user_id = fr.friend_id
  left join public.friend_preferences p on p.user_id = v_user and p.friend_id = fr.friend_id
  left join lateral (
    select c.title, c.cooked_on
    from public.cooks c
    where c.user_id = fr.friend_id
      and c.status = 'published' and c.deleted_at is null -- 讓 cooks_user_cooked 用得上
      and private.can_view_cook(v_user, c.id)
    order by c.cooked_on desc, c.published_at desc, c.id desc
    limit 1
  ) lc on true
  order by lc.cooked_on desc nulls last, fr.accepted_at desc, fr.friend_id;
end;
$$;
