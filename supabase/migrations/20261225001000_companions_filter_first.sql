-- 「也想做」「做過」的名單：不是好友的人做的紀錄，先用場地篩完再逐筆判斷看不看得到

create or replace function private.wish_companion_rows(p_viewer uuid, p_ids uuid[]) RETURNS TABLE(wish_id uuid, kind text, level text, user_id uuid, display_name text, cook_id uuid, at timestamp with time zone)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  with x as (
    select w.id, w.user_id, w.source_cook_id from public.wishes w where w.id = any (p_ids) and w.deleted_at is null
  ),
  -- 同一道菜的想做與紀錄（規則見 match_pairs）
  pair as materialized (
    select p.* from private.match_pairs(array(select m from private.match_items m join x on x.id = m.wish_id)) p
  ),
  -- 從誰的紀錄收進來的：卡片上已經寫了那個人，不再列。看得到來源才算，和 wish_origin（卡片標題）的判斷相同
  src as materialized (
    select x.id as wish_id, sc.user_id
    from x
    join public.cooks sc on sc.id = x.source_cook_id
    where private.can_view_cook(p_viewer, sc.id)
  ),
  -- 看得到的也想做：已分享、沒刪除，作者是直接好友（不含封鎖）；和 can_view_post 對想做的判斷相同，直接寫條件省掉逐筆呼叫
  fr as materialized (
    select f.id from private.friend_ids(p_viewer) f(id) where not private.is_blocked(p_viewer, f.id)
  ),
  wishers as (
    select g.wish_id, m.user_id, m.created_at as at,
      (m.cooked_cook_id is not null or m.done_at is not null) as done,
      case when m.cooked_cook_id is not null and private.can_view_cook(p_viewer, m.cooked_cook_id) then m.cooked_cook_id end as cook_id
    from pair g
    join x on x.id = g.wish_id
    join public.wishes m on m.id = g.other_wish_id
    where m.deleted_at is null and m.shared_to_feed and m.user_id <> p_viewer and m.user_id <> x.user_id
      and m.user_id in (select fr.id from fr)
  ),
  -- 不是好友的人做的：先用場地篩完（materialized 固定這個順序），留下的幾筆才交給 can_view_cook；
  -- 不固定的話，資料庫可能對全站同一道菜的每一筆都呼叫一次
  other as materialized (
    select g.wish_id, c0.id as cid from pair g join public.cooks c0 on c0.id = g.other_cook_id
    where c0.user_id not in (select fr.id from fr)
      and c0.version_id in (select v.id from public.versions v where v.venue_user_id = p_viewer or v.venue_user_id in (select fr.id from fr))
  ),
  -- 每個人留最近一筆看得到的。同一道菜的紀錄可能來自全站的人，先分成兩種再判斷：
  -- 好友直接比可見範圍；其他人要場地是我或我的好友，再交給 can_view_cook
  cooks as (
    select distinct on (x.id, c.user_id) x.id as wish_id, c.user_id, c.id as cook_id, coalesce(c.published_at, c.created_at) as at
    from (
      select g.wish_id, c0.id as cid from pair g join public.cooks c0 on c0.id = g.other_cook_id
      where c0.user_id in (select fr.id from fr) and c0.visibility = 'friends'
      union all
      select o.wish_id, o.cid from other o where private.can_view_cook(p_viewer, o.cid)
    ) k
    join x on x.id = k.wish_id
    join public.cooks c on c.id = k.cid
    where c.status = 'published' and c.deleted_at is null and c.purged_at is null
      and c.user_id is not null and c.user_id <> p_viewer and c.user_id <> x.user_id
    order by x.id, c.user_id, coalesce(c.published_at, c.created_at) desc
  ),
  cooked as (
    select distinct on (a.wish_id, a.user_id) a.wish_id, a.user_id, a.cook_id, a.at
    from (
      select cs.wish_id, cs.user_id, cs.cook_id, cs.at from cooks cs
      union all
      select wd.wish_id, wd.user_id, wd.cook_id, wd.at from wishers wd where wd.done
    ) a
    order by a.wish_id, a.user_id, (a.cook_id is null), a.at desc
  ),
  also as (
    select distinct on (wr.wish_id, wr.user_id) wr.wish_id, wr.user_id, null::uuid as cook_id, wr.at
    from wishers wr
    where not exists (select 1 from cooked cd where cd.wish_id = wr.wish_id and cd.user_id = wr.user_id)
    order by wr.wish_id, wr.user_id, wr.at desc
  ),
  allp as (
    select u.*
    from (
      select 'also'::text as kind, a.* from also a
      union all
      select 'cooked'::text, c.* from cooked c
    ) u
    where not exists (select 1 from src where src.wish_id = u.wish_id and src.user_id = u.user_id)
  ),
  -- 身分等級每個人只算一次（一頁的名單裡同一位朋友會在很多則想做出現）
  lvl as materialized (
    select u.user_id, private.identity_level(p_viewer, u.user_id) as level
    from (select distinct a.user_id from allp a) u
  ),
  lv as (
    select p.*, l.level from allp p join lvl l on l.user_id = p.user_id
  )
  select lv.wish_id, lv.kind, lv.level,
    case when lv.level <> 'anonymous' then lv.user_id end,
    case when lv.level <> 'anonymous' then i.display_name end,
    lv.cook_id, lv.at
  from lv
  left join public.user_identities i on i.user_id = lv.user_id and lv.level <> 'anonymous';
$$;
