-- 2-40 朋友的頁面「我們之間」（02 I〈朋友的頁面〉、16 社群）：shared_dishes。不動資料表。
--
-- 同一道菜：有一道菜（dish_id）就看一道菜；沒有的看網址（紀錄是參考的網址、想做是收進來的網址），
-- 和同一個網址的另一邊算同一道。都對不到的不列，不用菜名比。
-- 他那一邊只算呼叫者看得到的紀錄與他分享的想做；我這一邊算我自己全部的（這一頁只有我看得到）。不回任何數字。
create function public.shared_dishes(p_user_id uuid)
returns table (
  kind text,
  dish_key text,
  dish_name text,
  their_cook_id uuid,
  their_wish_id uuid,
  their_thumb_path text,
  their_thumb_url text,
  my_cook_id uuid,
  my_wish_id uuid,
  my_thumb_path text,
  my_thumb_url text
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

  return query
  with item as materialized (
    -- 紀錄：已發佈、沒刪除；他的要我看得到
    select c.user_id = v_user as mine, true as done, c.id as cook_id, null::uuid as wish_id,
           v.dish_id, c.title, c.published_at as at,
           array(select s.ancestor_id from public.cook_sources s where s.cook_id = c.id and s.kind = 'ancestor') as ancestor_ids
    from public.cooks c
    join public.versions v on v.id = c.version_id
    where c.user_id in (v_user, p_user_id)
      and c.status = 'published' and c.deleted_at is null and c.purged_at is null
      and (c.user_id = v_user or private.can_view_cook(v_user, c.id))
    union all
    -- 想做：我的全部（含沒分享的）；他的只有分享中的。
    -- 做過了＝寫出的紀錄還在，或標成做過了；寫出的紀錄我看得到時，這一筆就用那筆紀錄
    select w.user_id = v_user, ck.id is not null or w.done_at is not null,
           case when ck.id is not null and (w.user_id = v_user or private.can_view_cook(v_user, ck.id)) then ck.id end,
           w.id, w.dish_id, w.title, w.created_at,
           case when w.ancestor_id is null then '{}'::uuid[] else array[w.ancestor_id] end
    from public.wishes w
    left join public.cooks ck on ck.id = w.cooked_cook_id
      and ck.status = 'published' and ck.deleted_at is null and ck.purged_at is null
    where w.user_id in (v_user, p_user_id) and w.deleted_at is null
      and (w.user_id = v_user or (w.shared_to_feed and private.can_view_post(v_user, w.id)))
  ),
  -- 哪個網址是哪一道菜（兩邊算得到的項目裡有一道菜的）
  url_dish as (
    select distinct a.ancestor_id, i.dish_id
    from item i cross join lateral unnest(i.ancestor_ids) as a(ancestor_id)
    where i.dish_id is not null
  ),
  keyed as (
    select 'dish:' || i.dish_id as gkey, i.* from item i where i.dish_id is not null
    union all
    select coalesce('dish:' || u.dish_id, 'url:' || a.ancestor_id::text), i.*
    from item i
    cross join lateral unnest(i.ancestor_ids) as a(ancestor_id)
    left join url_dish u on u.ancestor_id = a.ancestor_id
    where i.dish_id is null
  ),
  grp as (
    select k.gkey,
           coalesce(bool_or(k.done) filter (where not k.mine), false) as they_cooked,
           coalesce(bool_or(not k.done) filter (where not k.mine), false) as they_want,
           coalesce(bool_or(k.done) filter (where k.mine), false) as i_cooked,
           coalesce(bool_or(not k.done) filter (where k.mine), false) as i_want,
           max(k.at) as latest
    from keyed k
    group by k.gkey
  ),
  -- 一道菜只進一組：都做過 → 他想做、我做過 → 我想做、他做過 → 都想做
  classified as (
    select g.gkey, g.latest,
           case
             when g.they_cooked and g.i_cooked then 1
             when g.they_want and g.i_cooked then 2
             when g.they_cooked and g.i_want then 3
             when g.they_want and g.i_want then 4
           end as rank
    from grp g
  ),
  -- 兩邊各挑一筆：照這一組的意思挑做過的或想做的；有紀錄的優先，再挑最近的
  paired as (
    select cl.gkey, cl.rank, cl.latest,
           th.cook_id as t_cook, th.wish_id as t_wish, th.title as t_title, th.ancestor_ids as t_ancestors,
           me.cook_id as m_cook, me.wish_id as m_wish, me.ancestor_ids as m_ancestors
    from classified cl
    cross join lateral (
      select k.cook_id, k.wish_id, k.title, k.ancestor_ids from keyed k
      where k.gkey = cl.gkey and not k.mine and k.done = (cl.rank in (1, 3))
      order by (k.cook_id is null), k.at desc, coalesce(k.cook_id, k.wish_id) desc
      limit 1
    ) th
    cross join lateral (
      select k.cook_id, k.wish_id, k.ancestor_ids from keyed k
      where k.gkey = cl.gkey and k.mine and k.done = (cl.rank in (1, 2))
      order by (k.cook_id is null), k.at desc, coalesce(k.cook_id, k.wish_id) desc
      limit 1
    ) me
    where cl.rank is not null
  ),
  -- 一筆紀錄參考了好幾個網址時，兩邊同樣的一對只列一次
  deduped as (
    select distinct on (coalesce(p.t_cook, p.t_wish), coalesce(p.m_cook, p.m_wish)) p.*
    from paired p
    order by coalesce(p.t_cook, p.t_wish), coalesce(p.m_cook, p.m_wish), p.rank, p.gkey
  )
  select
    (array['both_cooked', 'i_cooked_they_want', 'they_cooked_i_want', 'both_want'])[d.rank],
    d.gkey,
    coalesce(ds.name, d.t_title),
    d.t_cook,
    case when d.t_cook is null then d.t_wish end,
    tp.thumb_path,
    case when tp.thumb_path is null then (
      select a.thumbnail_url from public.ancestors a
      where a.id = any (d.t_ancestors) and a.thumbnail_url is not null order by a.id limit 1
    ) end,
    d.m_cook,
    case when d.m_cook is null then d.m_wish end,
    mp.thumb_path,
    case when mp.thumb_path is null then (
      select a.thumbnail_url from public.ancestors a
      where a.id = any (d.m_ancestors) and a.thumbnail_url is not null order by a.id limit 1
    ) end
  from deduped d
  left join public.dishes ds on 'dish:' || ds.id = d.gkey
  left join lateral (
    select ph.thumb_path from public.photos ph
    where ph.owner_type = 'cook' and ph.owner_id = d.t_cook
    order by ph.sort_order limit 1
  ) tp on true
  left join lateral (
    select ph.thumb_path from public.photos ph
    where ph.owner_type = 'cook' and ph.owner_id = d.m_cook
    order by ph.sort_order limit 1
  ) mp on true
  order by d.rank, d.latest desc, d.gkey;
end;
$$;
revoke execute on function public.shared_dishes(uuid) from public, anon, service_role;
grant execute on function public.shared_dishes(uuid) to authenticated;
