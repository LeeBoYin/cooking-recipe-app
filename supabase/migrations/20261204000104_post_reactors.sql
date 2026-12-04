-- 2-24 誰按了反應（02 J、17 反應列）
-- 1. post_reactors：一則動態的反應名單。看不到身分的人不回傳 user_id 與名字；互相封鎖的人不出現；看不到這則動態就回錯誤
-- 2. post_social 多回傳 reactor_count（按了反應的人數，不是反應數）
-- 3. 產品事件白名單加上 social.reactors_opened

---------------------------------------------------------------------------
-- 1. post_reactors
---------------------------------------------------------------------------
-- level：self（自己）、named（好友、朋友的朋友，照 identity_level）、anonymous（更遠的人：user_id 與名字都是 null）。
-- person：這一份名單裡「同一個人」的編號（依這個人第一次按的時間排，只在這次呼叫內有意義、不對應任何帳號），
-- 讓畫面能把匿名的人按了幾種反應合成一列，又不洩漏是誰。
-- 名單由資料庫判斷，不靠前端隱藏。互相封鎖的人不回傳（也不算匿名的一位）。
create function public.post_reactors(p_post_id uuid)
returns table (
  kind text,
  level text,
  person integer,
  user_id uuid,
  display_name text,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
begin
  if not private.can_view_post(v_user, p_post_id)
     or not exists (select 1 from public.posts p where p.id = p_post_id and p.deleted_at is null) then
    raise exception 'post_not_found' using errcode = 'P0002';
  end if;

  return query
  select
    x.kind,
    x.level,
    (dense_rank() over (order by x.first_at, x.user_id))::integer,
    case when x.level <> 'anonymous' then x.user_id end,
    case when x.level <> 'anonymous' then i.display_name end,
    x.created_at
  from (
    select r.kind, r.user_id, r.created_at, private.identity_level(v_user, r.user_id) as level,
      min(r.created_at) over (partition by r.user_id) as first_at
    from public.reactions r
    where r.post_id = p_post_id
      and not private.is_blocked(v_user, r.user_id)
  ) x
  left join public.user_identities i on i.user_id = x.user_id and x.level <> 'anonymous'
  order by x.created_at, x.kind, x.user_id;
end;
$$;

revoke execute on function public.post_reactors(uuid) from public, anon, service_role;
grant execute on function public.post_reactors(uuid) to authenticated;

---------------------------------------------------------------------------
-- 2. post_social：加上 reactor_count
---------------------------------------------------------------------------
drop function public.post_social(uuid[]);

create function public.post_social(p_post_ids uuid[])
returns table (
  post_id uuid,
  reactions jsonb,
  comment_count integer,
  latest_comment jsonb,
  reactor_count integer
)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    pid,
    coalesce((
      select jsonb_agg(
        jsonb_build_object('kind', x.kind, 'count', x.n, 'mine', x.mine)
        order by x.n desc, x.first_at
      )
      from (
        select r.kind, count(*)::int as n, bool_or(r.user_id = (select auth.uid())) as mine, min(r.created_at) as first_at
        from public.reactions r
        where r.post_id = pid
        group by r.kind
      ) x
    ), '[]'::jsonb),
    (select count(*)::int from public.comments c where c.post_id = pid),
    (
      select jsonb_build_object('id', c.id, 'user_id', c.user_id, 'text', c.text, 'created_at', c.created_at)
      from public.comments c
      where c.post_id = pid
      order by c.created_at desc, c.id desc
      limit 1
    ),
    (select count(distinct r.user_id)::int from public.reactions r where r.post_id = pid)
  from unnest(p_post_ids[1:50]) as pid;
$$;

revoke execute on function public.post_social(uuid[]) from public, anon, service_role;
grant execute on function public.post_social(uuid[]) to authenticated;

---------------------------------------------------------------------------
-- 3. 產品事件白名單：加上 social.reactors_opened
---------------------------------------------------------------------------
create or replace function private.product_event_names()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['app.open', 'screen.view', 'cook.start', 'cook.photos_picked', 'cook.publish', 'cook.abandon', 'cook.draft_saved', 'cook.draft_published', 'cook.edited', 'cook.starred', 'cook.deleted', 'cook.restored', 'version.branched', 'link.pasted', 'share_in.received', 'wish.add', 'wish.cooked', 'wish.deleted', 'friend.added', 'friend.muted', 'friend.removed', 'friend.blocked', 'friend.suggestion_dismissed', 'welcome.hidden', 'invite.created', 'invite.shared', 'social.reaction', 'social.comment', 'social.comment_deleted', 'social.reactors_opened', 'notification.opened', 'push.ask', 'push.permission', 'push.toggled', 'feed.end_reached', 'feed.new_loaded', 'onboarding.step', 'settings.changed', 'error']
$$;
