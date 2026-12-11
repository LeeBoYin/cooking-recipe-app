-- 2-39 朋友的頁面（02 I〈朋友的頁面〉、16 社群）：person_page、person_dishes、person_wishes。
-- 不動資料表。my_dishes 的分組搬進 private.dishes_of，和 person_dishes 共用；my_dishes 回傳的內容不變，舊版 App 相容。

---------------------------------------------------------------------------
-- 1. 打得開誰的頁面
---------------------------------------------------------------------------
-- 好友、彼此沒有封鎖、對方帳號啟用中。朋友的朋友、自己都不算
create function private.can_open_person(p_viewer uuid, p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_friend(p_viewer, p_user)
    and not private.is_blocked(p_viewer, p_user)
    and exists (select 1 from public.user_profiles p where p.user_id = p_user and p.status = 'active');
$$;
revoke execute on function private.can_open_person(uuid, uuid) from public, anon, authenticated, service_role;

---------------------------------------------------------------------------
-- 2. 一個人做過的菜（我的菜、朋友的「做過的」共用）
---------------------------------------------------------------------------
-- 依 coalesce(dish_id, branched_from_version_id, id) 分組。只算 p_owner 已發佈、沒刪除、p_viewer 看得到的紀錄；
-- 標星那一筆看不到時，封面與版本名字用看得到的最近一筆。依最近一次由新到舊
create function private.dishes_of(p_owner uuid, p_viewer uuid)
returns table (
  group_key text,
  dish_id text,
  dish_name text,
  cover_cook_id uuid,
  cover_photo_id uuid,
  cover_thumb_path text,
  last_cook_id uuid,
  last_cooked_on date,
  last_title text,
  first_cooked_on date,
  cook_count integer,
  versions jsonb
)
language sql
stable
security definer
set search_path = ''
as $$
  with pc as (
    select c.id, c.version_id, c.title, c.cooked_on, c.published_at
    from public.cooks c
    where c.user_id = p_owner and c.status = 'published' and c.deleted_at is null and c.purged_at is null
      -- 自己的一律看得到，不用逐筆判斷
      and (p_owner = p_viewer or private.can_view_cook(p_viewer, c.id))
  ),
  vv as (
    select v.id, v.label, v.starred_cook_id, v.created_at, v.branched_from_version_id is not null as branched,
           coalesce(v.dish_id, v.branched_from_version_id::text, v.id::text) as gkey
    from public.versions v
    where v.user_id = p_owner and exists (select 1 from pc where pc.version_id = v.id)
  ),
  ranked as (
    select pc.id, pc.version_id, pc.title, pc.cooked_on, vv.gkey,
           row_number() over (partition by vv.gkey order by pc.cooked_on desc, pc.published_at desc, pc.id desc) as g_rank
    from pc join vv on vv.id = pc.version_id
  ),
  ver as (
    select vv.id, vv.gkey, vv.label, vv.created_at, vv.branched, rep.id as rep_cook_id, rep.title as rep_title,
           rep.cooked_on as rep_cooked_on, rep.is_star,
           (select count(*)::int from pc where pc.version_id = vv.id) as n
    from vv
    cross join lateral (
      select pc.id, pc.title, pc.cooked_on, coalesce(pc.id = vv.starred_cook_id, false) as is_star
      from pc where pc.version_id = vv.id
      order by coalesce(pc.id = vv.starred_cook_id, false) desc, pc.cooked_on desc, pc.published_at desc, pc.id desc
      limit 1
    ) rep
  ),
  grp as (
    select r.gkey, min(r.cooked_on) as first_on, count(*)::int as n,
           max(r.id::text) filter (where r.g_rank = 1)::uuid as last_cook_id
    from ranked r group by r.gkey
  ),
  cover as (
    select distinct on (ve.gkey) ve.gkey, ve.rep_cook_id as cook_id
    from ver ve order by ve.gkey, ve.is_star desc, ve.rep_cooked_on desc, ve.rep_cook_id desc
  )
  select g.gkey, d.id, d.name, cv.cook_id, ph.id, ph.thumb_path,
         g.last_cook_id, lc.cooked_on, lc.title, g.first_on, g.n,
         (select jsonb_agg(jsonb_build_object(
             'version_id', ve.id, 'label', ve.label, 'name', coalesce(ve.label, ve.rep_title),
             'starred', ve.is_star, 'cook_count', ve.n, 'branched', ve.branched
           ) order by ve.branched, ve.created_at, ve.id)
          from ver ve where ve.gkey = g.gkey)
  from grp g
  join pc lc on lc.id = g.last_cook_id
  join cover cv on cv.gkey = g.gkey
  left join public.dishes d on d.id = g.gkey
  left join lateral (
    select p.id, p.thumb_path from public.photos p
    where p.owner_type = 'cook' and p.owner_id = cv.cook_id
    order by p.sort_order limit 1
  ) ph on true
  order by lc.cooked_on desc, g.last_cook_id desc;
$$;
revoke execute on function private.dishes_of(uuid, uuid) from public, anon, authenticated, service_role;

create or replace function public.my_dishes()
returns table (
  group_key text,
  dish_id text,
  dish_name text,
  cover_cook_id uuid,
  cover_photo_id uuid,
  cover_thumb_path text,
  last_cook_id uuid,
  last_cooked_on date,
  last_title text,
  first_cooked_on date,
  cook_count integer,
  versions jsonb
)
language sql
stable
security definer
set search_path = ''
as $$
  select * from private.dishes_of((select auth.uid()), (select auth.uid()));
$$;

---------------------------------------------------------------------------
-- 3. 朋友的頁面
---------------------------------------------------------------------------

-- 頂端：暱稱、一句自我介紹、我有沒有設不看他的動態。打不開的人回零列
create function public.person_page(p_user_id uuid)
returns table (display_name text, bio text, muted boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
begin
  if not private.can_open_person(v_user, p_user_id) then
    return;
  end if;
  return query
  select i.display_name, i.bio, coalesce((
    select fp.mute_feed from public.friend_preferences fp where fp.user_id = v_user and fp.friend_id = p_user_id
  ), false)
  from public.user_identities i
  where i.user_id = p_user_id;
end;
$$;
revoke execute on function public.person_page(uuid) from public, anon, service_role;
grant execute on function public.person_page(uuid) to authenticated;

-- 「做過的」：和 my_dishes 同一種分組與欄位
create function public.person_dishes(p_user_id uuid)
returns table (
  group_key text,
  dish_id text,
  dish_name text,
  cover_cook_id uuid,
  cover_photo_id uuid,
  cover_thumb_path text,
  last_cook_id uuid,
  last_cooked_on date,
  last_title text,
  first_cooked_on date,
  cook_count integer,
  versions jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
begin
  if not private.can_open_person(v_user, p_user_id) then
    return;
  end if;
  return query select * from private.dishes_of(p_user_id, v_user);
end;
$$;
revoke execute on function public.person_dishes(uuid) from public, anon, service_role;
grant execute on function public.person_dishes(uuid) to authenticated;

-- 「想做」：這個人分享到動態、看得到的想做，最新的在前。wish 直接用 post_card 的（和 feed_page 的 wish 相同欄位），
-- 沒分享的想做沒有動態或動態不是 friends，不會出現；清單與備註不回
create function public.person_wishes(
  p_user_id uuid,
  p_before_published_at timestamptz default null,
  p_before_id uuid default null,
  p_limit integer default 20
)
returns table (
  post_id uuid,
  author_id uuid,
  author_name text,
  published_at timestamptz,
  has_more boolean,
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
  if not private.can_open_person(v_user, p_user_id) then
    return;
  end if;

  return query
  with visible as materialized (
    select p.id, p.published_at
    from public.posts p
    where p.author_id = p_user_id and p.kind = 'wish' and p.visibility = 'friends' and p.deleted_at is null
      and (p_before_published_at is null or (p.published_at, p.id) < (p_before_published_at, p_before_id))
      and private.can_view_post(v_user, p.id)
    order by p.published_at desc, p.id desc
    limit v_limit + 1
  ),
  page as materialized (
    select v.* from visible v order by v.published_at desc, v.id desc limit v_limit
  )
  select pg.id, c.author_id, c.author_name, pg.published_at,
         (select count(*) from visible) > v_limit,
         c.wish
  from page pg
  cross join lateral public.post_card(pg.id) c
  order by pg.published_at desc, pg.id desc;
end;
$$;
revoke execute on function public.person_wishes(uuid, timestamptz, uuid, integer) from public, anon, service_role;
grant execute on function public.person_wishes(uuid, timestamptz, uuid, integer) to authenticated;
