-- 2-04 動態：feed_page（03〈排序與挑時機〉、16 第五節〈社群〉、spikes/README.md 第 15 節）
-- 動態不能交給 RLS 逐列判斷：先取好友清單（排除不看動態的），候選依時間排好，再逐筆 can_view_post，取滿一頁就停。
-- 回傳格式依 kind 分開：cook 欄位只在 kind = 'cook' 時有值，wish 欄位只在 kind = 'wish' 時有值，之後加新的 kind 就多一欄。

create function public.feed_page(
  p_before_published_at timestamptz default null,
  p_before_id uuid default null,
  p_limit integer default 20
)
returns table (
  post_id uuid,
  kind text,
  author_id uuid,
  author_name text,
  published_at timestamptz,
  has_more boolean,
  cook jsonb,
  wish jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
  v_limit integer := least(greatest(coalesce(p_limit, 20), 1), 50);
begin
  if (p_before_published_at is null) <> (p_before_id is null) then
    raise exception 'invalid_cursor' using errcode = '22023';
  end if;

  return query
  with unmuted as materialized (
    select f.friend_id
    from private.friend_ids(v_user) f(friend_id)
    where not exists (
      select 1 from public.friend_preferences fp
      where fp.user_id = v_user and fp.friend_id = f.friend_id and fp.mute_feed
    )
  ),
  muted as materialized (
    select fp.friend_id from public.friend_preferences fp where fp.user_id = v_user and fp.mute_feed
  ),
  -- 候選：自己的動態（紀錄含只有自己看的；想做只有分享出去的）、不看動態以外的朋友作為作者或場地的動態
  cand as materialized (
    select p.id, p.kind, p.author_id, p.published_at, p.dish_id
    from public.posts p
    where p.deleted_at is null
      and (p_before_published_at is null or (p.published_at, p.id) < (p_before_published_at, p_before_id))
      and (
        (p.author_id = v_user and (p.kind = 'cook' or p.visibility = 'friends'))
        or (
          p.visibility = 'friends'
          and p.author_id is distinct from v_user
          and not exists (select 1 from muted m where m.friend_id = p.author_id)
          and (
            p.author_id in (select friend_id from unmuted)
            or p.venue_user_id in (select friend_id from unmuted)
            or p.venue_user_id = v_user
          )
        )
      )
    order by p.published_at desc, p.id desc
  ),
  visible as materialized (
    select c.*
    from cand c
    where private.can_view_post(v_user, c.id)
    order by c.published_at desc, c.id desc
    limit v_limit + 1
  ),
  page as materialized (
    select v.*, (row_number() over (order by v.published_at desc, v.id desc)) > v_limit as is_extra
    from visible v
  ),
  -- 和我有關：同一道菜（我做過或想做）、參考了同一個祖先
  my_dishes as (
    select vv.dish_id from public.versions vv where vv.user_id = v_user and vv.dish_id is not null
    union
    select w.dish_id from public.wishes w where w.user_id = v_user and w.deleted_at is null and w.dish_id is not null
  ),
  my_ancestors as (
    select cs.ancestor_id
    from public.cook_sources cs join public.cooks c on c.id = cs.cook_id
    where c.user_id = v_user and cs.ancestor_id is not null and c.deleted_at is null
    union
    select w.ancestor_id from public.wishes w where w.user_id = v_user and w.deleted_at is null and w.ancestor_id is not null
  ),
  ranked as (
    select
      pg.id, pg.kind, pg.author_id, pg.published_at, pg.is_extra,
      (pg.published_at at time zone 'Asia/Taipei')::date as day,
      -- 同一個人同一天連發：第三筆起往下排
      (row_number() over (
        partition by pg.author_id, (pg.published_at at time zone 'Asia/Taipei')::date
        order by pg.published_at, pg.id
      )) > 2 as demoted,
      pg.author_id is distinct from v_user and (
        pg.dish_id in (select md.dish_id from my_dishes md)
        or exists (
          select 1 from public.cook_sources cs
          where pg.kind = 'cook' and cs.cook_id = pg.id and cs.ancestor_id in (select ma.ancestor_id from my_ancestors ma)
        )
        or exists (
          select 1 from public.wishes w
          where pg.kind = 'wish' and w.id = pg.id and w.ancestor_id in (select ma.ancestor_id from my_ancestors ma)
        )
      ) as related
    from page pg
    where not pg.is_extra
  )
  select
    r.id,
    r.kind,
    r.author_id,
    i.display_name,
    r.published_at,
    exists (select 1 from page x where x.is_extra),
    case when r.kind = 'cook' then (
      select jsonb_build_object(
        'title', c.title,
        'subtitle', c.subtitle,
        'body', c.body,
        'cooked_on', c.cooked_on,
        'visibility', c.visibility,
        'photos', coalesce((
          select jsonb_agg(jsonb_build_object('thumb_path', ph.thumb_path, 'feed_path', ph.feed_path) order by ph.sort_order)
          from public.photos ph where ph.owner_type = 'cook' and ph.owner_id = c.id
        ), '[]'::jsonb)
      )
      from public.cooks c where c.id = r.id
    ) end,
    case when r.kind = 'wish' then (
      select jsonb_build_object(
        'title', w.title,
        'ancestor', case when a.id is null then null else to_jsonb(a) end
      )
      from public.wishes w left join public.ancestors a on a.id = w.ancestor_id where w.id = r.id
    ) end
  from ranked r
  left join public.user_identities i on i.user_id = r.author_id
  order by r.day desc, r.demoted, r.related desc, r.published_at desc, r.id desc;
end;
$$;

revoke execute on function public.feed_page(timestamptz, uuid, integer) from public, anon, service_role;
grant execute on function public.feed_page(timestamptz, uuid, integer) to authenticated;

---------------------------------------------------------------------------
-- 產品事件白名單：加上動態的兩個事件（和 packages/core 一致，有測試比對）
---------------------------------------------------------------------------

create or replace function private.product_event_names()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['app.open', 'screen.view', 'cook.start', 'cook.photos_picked', 'cook.publish', 'cook.abandon', 'cook.draft_saved', 'cook.draft_published', 'cook.edited', 'cook.starred', 'cook.deleted', 'cook.restored', 'version.branched', 'link.pasted', 'share_in.received', 'wish.add', 'wish.cooked', 'wish.deleted', 'friend.added', 'friend.muted', 'friend.removed', 'friend.blocked', 'feed.end_reached', 'feed.new_loaded', 'onboarding.step', 'settings.changed', 'error']
$$;
