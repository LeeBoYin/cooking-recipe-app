-- 2-99「我」頁朋友卡片的資料（02 I〈朋友卡片〉；16）
-- 「我們之間」的配對與去重抽成 private.friend_dish_pairs，一次可以算好幾位朋友；
-- shared_dishes 改用它（簽名、結果、排序、分頁都不變），my_friend_cards 也用它，兩邊不會說得不一樣。
-- 只加與改寫函式，不動資料表與資料，和前一版 App 相容。

---------------------------------------------------------------------------
-- match_pairs：規則與結果都不變，只讓「來源相同」用得到索引
---------------------------------------------------------------------------
create or replace function private.match_pairs(p_items private.match_items[], p_users uuid[] default null)
returns table(cook_id uuid, wish_id uuid, other_cook_id uuid, other_wish_id uuid, by_source boolean)
language sql stable set search_path = ''
as $$
  with x as materialized (
    select i.* from unnest(p_items) i
  ),
  hit as (
    select x.cook_id as xc, x.wish_id as xw, m.cook_id as mc, m.wish_id as mw, m.user_id, true as src
    from x
    -- offset 0：一筆一筆用來源的索引找。不這樣寫，比的筆數多時規劃器會把整張表逐筆比一次
    cross join lateral (select i.* from private.match_items i where i.source_keys && x.source_keys offset 0) m
    union all
    select x.cook_id, x.wish_id, m.cook_id, m.wish_id, m.user_id, false
    from x join private.match_items m on m.title_key = x.title_key
    union all
    select x.cook_id, x.wish_id, m.cook_id, m.wish_id, m.user_id, false
    from x join private.match_items m on m.title_dish = x.title_dish
    where not (x.has_source and m.has_source)
  )
  select h.xc, h.xw, h.mc, h.mw, bool_or(h.src)
  from hit h
  where (h.xc, h.xw) is distinct from (h.mc, h.mw)
    and (p_users is null or h.user_id = any (p_users))
  group by h.xc, h.xw, h.mc, h.mw;
$$;

---------------------------------------------------------------------------
-- 我和每位朋友之間的菜：一道菜一列，每位朋友各自配對、各自去重
---------------------------------------------------------------------------
-- 只給資料庫函式用：p_friends 打不打得開（can_open_person：好友、沒有封鎖、沒停用）一定由呼叫的函式先判斷。
-- 他那邊只有看得到的紀錄與分享中的想做；我這邊是全部。對打得開的好友，看得到的紀錄＝已發佈、沒刪除、
-- 可見範圍是好友，想做＝分享中、沒刪除，和 can_view_cook、can_view_post 的判斷相同；
-- 這裡直接寫條件，不對每一筆呼叫函式（30 位好友、幾千筆時，逐筆呼叫是主要的時間）。
create function private.friend_dish_pairs(p_viewer uuid, p_friends uuid[])
returns table (
  friend_id uuid,
  rank integer,          -- 1 都做過、2 他想做我做過、3 他做過我想做、4 都想做
  t_cook uuid, t_wish uuid, t_title text, t_ancestors uuid[], t_at timestamptz,
  m_cook uuid, m_wish uuid, m_ancestors uuid[], m_at timestamptz,
  latest timestamptz,    -- 這道菜兩邊最近的一筆
  gkey text
)
language sql stable security definer set search_path = ''
as $$
  with item as materialized (
    -- 紀錄：已發佈、沒刪除；他的要我看得到
    select c.id as key, c.user_id, c.user_id = p_viewer as mine, true as done, c.id as cook_id, null::uuid as wish_id,
           c.title, c.published_at as at,
           array(select s.ancestor_id from public.cook_sources s where s.cook_id = c.id and s.kind = 'ancestor') as ancestor_ids
    from public.cooks c
    where c.user_id = any (p_viewer || p_friends)
      and c.status = 'published' and c.deleted_at is null and c.purged_at is null
      and (c.user_id = p_viewer or c.visibility = 'friends')
    union all
    -- 想做：我的全部（含沒分享的）；他的只有分享中的。
    -- 做過了＝寫出的紀錄還在，或標成做過了；寫出的紀錄我看得到時，這一筆就用那筆紀錄
    select w.id, w.user_id, w.user_id = p_viewer, ck.id is not null or w.done_at is not null,
           case when ck.id is not null and (w.user_id = p_viewer or ck.visibility = 'friends') then ck.id end,
           w.id, w.title, w.created_at,
           case when w.ancestor_id is null then '{}'::uuid[] else array[w.ancestor_id] end
    from public.wishes w
    left join public.cooks ck on ck.id = w.cooked_cook_id
      and ck.status = 'published' and ck.deleted_at is null and ck.purged_at is null
    where w.user_id = any (p_viewer || p_friends) and w.deleted_at is null
      and (w.user_id = p_viewer or w.shared_to_feed)
  ),
  -- 他的一筆和我的一筆兩兩比（規則見 match_pairs）。不照一道菜分組：和中間那筆都像的兩筆，來源可能不同
  pair as materialized (
    select t.user_id as friend, t.key as t_key, m.key as m_key,
           case when t.done and m.done then 1 when m.done then 2 when t.done then 3 else 4 end as rank,
           t.cook_id as t_cook, t.wish_id as t_wish, t.title as t_title, t.ancestor_ids as t_ancestors, t.at as t_at,
           m.cook_id as m_cook, m.wish_id as m_wish, m.ancestor_ids as m_ancestors, m.at as m_at
    from private.match_pairs(
      array(
        select mi from private.match_items mi
        join item i on i.mine and i.key = coalesce(mi.wish_id, mi.cook_id)
      ),
      p_friends
    ) p
    join item m on m.mine and m.key = coalesce(p.wish_id, p.cook_id)
    join item t on not t.mine and t.key = coalesce(p.other_wish_id, p.other_cook_id)
  ),
  -- 先挑誰：都做過 → 他想做、我做過 → 我想做、他做過 → 都想做；同一組裡有紀錄的優先，再挑最近的
  ordered as materialized (
    select p.*, row_number() over (
      partition by p.friend
      order by p.rank, (p.t_cook is null), (p.m_cook is null), greatest(p.t_at, p.m_at) desc, least(p.t_at, p.m_at) desc, p.t_key desc, p.m_key desc
    ) as ord
    from pair p
  ),
  -- 一道菜只出現一次（我的同一筆可以同時對到好幾位朋友，所以每位朋友各自算）：和這一對的任何一邊是同一道菜的，有排更前面的就讓它
  t_best as (select o.t_key, min(o.ord) as ord, max(o.t_at) as t_at from ordered o group by o.t_key),
  m_best as (select o.friend, o.m_key, min(o.ord) as ord, max(o.m_at) as m_at from ordered o group by o.friend, o.m_key),
  near_m as (
    select o.friend, o.m_key, min(b.ord) as ord, max(b.t_at) as latest
    from ordered o join t_best b on b.t_key = o.t_key group by o.friend, o.m_key
  ),
  near_t as (
    select o.t_key, min(b.ord) as ord, max(b.m_at) as latest
    from ordered o join m_best b on b.friend = o.friend and b.m_key = o.m_key group by o.t_key
  ),
  deduped as (
    -- 想做和它寫出的紀錄會給出同一對，只列一次
    select distinct on (o.friend, coalesce(o.t_cook, o.t_wish), coalesce(o.m_cook, o.m_wish))
      o.*, greatest(nm.latest, nt.latest) as latest, o.t_key::text || ':' || o.m_key::text as gkey
    from ordered o
    join near_m nm on nm.friend = o.friend and nm.m_key = o.m_key
    join near_t nt on nt.t_key = o.t_key
    where o.ord = least(nm.ord, nt.ord)
    order by o.friend, coalesce(o.t_cook, o.t_wish), coalesce(o.m_cook, o.m_wish), o.ord
  )
  select d.friend, d.rank, d.t_cook, d.t_wish, d.t_title, d.t_ancestors, d.t_at,
         d.m_cook, d.m_wish, d.m_ancestors, d.m_at, d.latest, d.gkey
  from deduped d;
$$;
revoke all on function private.friend_dish_pairs(uuid, uuid[]) from public, anon, authenticated, service_role;

---------------------------------------------------------------------------
-- 我們之間：改用上面的配對
---------------------------------------------------------------------------
create or replace function public.shared_dishes(p_user_id uuid, p_kind text DEFAULT NULL::text, p_limit integer DEFAULT NULL::integer, p_before jsonb DEFAULT NULL::jsonb) RETURNS TABLE(kind text, dish_key text, dish_name text, their_cook_id uuid, their_wish_id uuid, their_thumb_path text, their_thumb_url text, my_cook_id uuid, my_wish_id uuid, my_thumb_path text, my_thumb_url text, latest_at timestamp with time zone, their_at timestamp with time zone, my_at timestamp with time zone, their_excerpt text, my_excerpt text, their_share_text text, my_note text, their_marked_only boolean, my_marked_only boolean, their_ancestor jsonb, my_ancestor jsonb, their_source_cook_id uuid, my_source_cook_id uuid)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
  v_kinds constant text[] := array['both_cooked', 'i_cooked_they_want', 'they_cooked_i_want', 'both_want'];
begin
  if not private.can_open_person(v_user, p_user_id) then
    return;
  end if;

  return query
  -- 同一道菜的配對與去重在 friend_dish_pairs；這裡只挑游標之後的、要的那一組，每組各自從最新的數起
  with ranked as (
    select d.*, row_number() over (partition by d.rank order by d.latest desc, d.gkey) as rn
    from private.friend_dish_pairs(v_user, array[p_user_id]) d
    where (p_kind is null or v_kinds[d.rank] = p_kind)
      and (p_before is null
        or d.latest < (p_before ->> 'at')::timestamptz
        or (d.latest = (p_before ->> 'at')::timestamptz and d.gkey > (p_before ->> 'key')))
  )
  select
    v_kinds[d.rank],
    d.gkey,
    d.t_title,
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
    ) end,
    d.latest,
    coalesce(tc.published_at, tw.created_at),
    coalesce(mc.published_at, mw.created_at),
    private.body_excerpt(tc.body),
    private.body_excerpt(mc.body),
    tw.share_text,
    mw.note,
    d.t_cook is null and d.rank in (1, 3),
    d.m_cook is null and d.rank in (1, 2),
    -- 祖先：參考了好幾個網址時，先挑兩邊都有的那一個，再挑有縮圖的
    (select to_jsonb(a) from public.ancestors a where a.id = any (d.t_ancestors)
      order by a.id <> all (d.m_ancestors), a.thumbnail_url is null, a.id limit 1),
    (select to_jsonb(a) from public.ancestors a where a.id = any (d.m_ancestors)
      order by a.id <> all (d.t_ancestors), a.thumbnail_url is null, a.id limit 1),
    -- 想做的來源紀錄：看得到才給
    (select sc.id from public.cooks sc
      where sc.id = tw.source_cook_id and sc.status = 'published' and sc.deleted_at is null and sc.purged_at is null
        and (sc.user_id = v_user or private.can_view_cook(v_user, sc.id))),
    (select sc.id from public.cooks sc
      where sc.id = mw.source_cook_id and sc.status = 'published' and sc.deleted_at is null and sc.purged_at is null
        and (sc.user_id = v_user or private.can_view_cook(v_user, sc.id)))
  from ranked d
  left join public.cooks tc on tc.id = d.t_cook
  left join public.cooks mc on mc.id = d.m_cook
  -- 想做只在那一邊沒有紀錄時才讀（和回傳的 wish_id 一致）
  left join public.wishes tw on tw.id = d.t_wish and d.t_cook is null
  left join public.wishes mw on mw.id = d.m_wish and d.m_cook is null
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
  where p_limit is null or d.rn <= p_limit
  order by d.rank, d.latest desc, d.gkey;
end;
$$;

---------------------------------------------------------------------------
-- 卡片一邊的縮圖
---------------------------------------------------------------------------
-- 紀錄的第一張照片；沒有照片時給祖先的縮圖網址（和 shared_dishes 相同）
create function private.card_item_thumb(p_cook uuid, p_ancestors uuid[], out path text, out url text)
language sql stable security definer set search_path = ''
as $$
  select ph.thumb_path, case when ph.thumb_path is null then (
    select a.thumbnail_url from public.ancestors a
    where a.id = any (p_ancestors) and a.thumbnail_url is not null order by a.id limit 1
  ) end
  from (select 1) one
  left join lateral (
    select x.thumb_path from public.photos x
    where x.owner_type = 'cook' and x.owner_id = p_cook
    order by x.sort_order limit 1
  ) ph on true;
$$;
revoke all on function private.card_item_thumb(uuid, uuid[]) from public, anon, authenticated, service_role;

---------------------------------------------------------------------------
-- 「我」頁的朋友卡片
---------------------------------------------------------------------------
-- lines 是 0～2 行、有順序的 jsonb 陣列，每行：
--   kind：they_cooked_i_want、i_cooked_they_want、both_cooked、both_want（你們之間），cooked、wants（他的近況）
--   dish_name、their_cook_id／their_wish_id、my_cook_id／my_wish_id、
--   their_thumb_path／their_thumb_url、my_thumb_path／my_thumb_url（照片路徑，沒有照片才給祖先的縮圖網址）、at
create function public.my_friend_cards()
returns table (
  friend_id uuid, display_name text, bio text, avatar_path text, muted boolean, look_muted boolean, lines jsonb
)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
  v_kinds constant text[] := array['both_cooked', 'i_cooked_they_want', 'they_cooked_i_want', 'both_want'];
  v_friends uuid[];  -- 打得開的好友
  v_shown uuid[];    -- 其中要給摘要的（沒有設不看動態）
begin
  select coalesce(array_agg(f.id), '{}'),
         coalesce(array_agg(f.id) filter (where not exists (
           select 1 from public.friend_preferences p where p.user_id = v_user and p.friend_id = f.id and p.mute_feed
         )), '{}')
    into v_friends, v_shown
  from private.friend_ids(v_user) f(id)
  where private.can_open_person(v_user, f.id);

  return query
  with
  -- 卡片上的時間依序看：紀錄的發佈、標成做過了的標記、分享到動態（現在分享中才算）、收進來的時間
  pair as materialized (
    select d.*, greatest(
             coalesce(tc.published_at, tw.done_at, tp.published_at, tw.created_at),
             coalesce(mc.published_at, mw.done_at, mp.published_at, mw.created_at)
           ) as at
    from private.friend_dish_pairs(v_user, v_shown) d
    left join public.cooks tc on tc.id = d.t_cook
    left join public.cooks mc on mc.id = d.m_cook
    left join public.wishes tw on tw.id = d.t_wish
    left join public.wishes mw on mw.id = d.m_wish
    left join public.posts tp on tp.id = tw.id and tw.shared_to_feed
    left join public.posts mp on mp.id = mw.id and mw.shared_to_feed
  ),
  relation as materialized (
    select p.*, row_number() over (
      partition by p.friend_id
      order by p.at desc, array_position(array[3, 2, 1, 4], p.rank), p.gkey
    ) as rn
    from pair p
  ),
  -- 他的近況：最近發佈的紀錄，或最近分享的想做；標成做過了的想做算做過。
  -- v_shown 都是打得開的好友，看得到的條件直接寫（同 friend_dish_pairs）
  news as materialized (
    select f.id as friend_id, n.*
    from unnest(v_shown) f(id)
    cross join lateral (
      (select c.id as cook_id, null::uuid as wish_id, c.title, true as done, c.published_at as at,
              array(select s.ancestor_id from public.cook_sources s where s.cook_id = c.id and s.kind = 'ancestor') as ancestors
       from public.cooks c
       where c.user_id = f.id and c.status = 'published' and c.deleted_at is null and c.purged_at is null
         and c.visibility = 'friends'
       order by c.published_at desc, c.id desc limit 1)
      union all
      (select null, w.id, w.title, w.done_at is not null or ck.id is not null,
              coalesce(w.done_at, wp.published_at, w.created_at) as at,
              case when w.ancestor_id is null then '{}'::uuid[] else array[w.ancestor_id] end
       from public.wishes w
       left join public.posts wp on wp.id = w.id
       left join public.cooks ck on ck.id = w.cooked_cook_id
         and ck.status = 'published' and ck.deleted_at is null and ck.purged_at is null
       where w.user_id = f.id and w.deleted_at is null and w.shared_to_feed
         -- 寫出的紀錄看得到時，那筆紀錄自己就在上面
         and (ck.id is null or ck.visibility <> 'friends')
       order by 5 desc, w.id desc limit 1)
      order by at desc, done desc, cook_id nulls last limit 1
    ) n
  ),
  -- 和第 1 行同一道菜的每一筆：第 1 行兩邊的那兩筆，加上和它們對得到的
  top_item as materialized (
    select r.friend_id, i.id
    from relation r
    cross join lateral unnest(array[r.t_cook, r.t_wish, r.m_cook, r.m_wish]) i(id)
    where r.rn = 1 and i.id is not null
  ),
  same_dish as materialized (
    select ti.friend_id, ti.id from top_item ti
    union
    select ti.friend_id, coalesce(p.other_cook_id, p.other_wish_id)
    from private.match_pairs(
      array(
        select mi from private.match_items mi where mi.cook_id in (select ti.id from top_item ti)
        union all
        select mi from private.match_items mi where mi.wish_id in (select ti.id from top_item ti)
      ),
      v_user || v_shown
    ) p
    join top_item ti on ti.id = coalesce(p.cook_id, p.wish_id)
  ),
  news_line as (
    select n.* from news n
    where not exists (
      select 1 from same_dish s where s.friend_id = n.friend_id and s.id in (n.cook_id, n.wish_id)
    )
  ),
  next_relation as (
    select distinct on (r.friend_id) r.*
    from relation r
    where r.rn > 1
      and not exists (select 1 from news_line n where n.friend_id = r.friend_id)
      and not exists (
        select 1 from same_dish s where s.friend_id = r.friend_id and s.id in (r.t_cook, r.t_wish)
      )
    order by r.friend_id, r.rn
  ),
  line as (
    select r.friend_id, 1 as pos, v_kinds[r.rank] as kind, r.t_title as title, r.t_cook, r.t_wish, r.t_ancestors, r.m_cook, r.m_wish, r.m_ancestors, r.at
    from relation r where r.rn = 1
    union all
    select r.friend_id, 2, v_kinds[r.rank], r.t_title, r.t_cook, r.t_wish, r.t_ancestors, r.m_cook, r.m_wish, r.m_ancestors, r.at
    from next_relation r
    union all
    select n.friend_id, 2, case when n.done then 'cooked' else 'wants' end, n.title, n.cook_id, n.wish_id, n.ancestors, null, null, null, n.at
    from news_line n
  ),
  card as (
    select l.friend_id, jsonb_agg(jsonb_build_object(
      'kind', l.kind,
      'dish_name', l.title,
      'their_cook_id', l.t_cook,
      'their_wish_id', case when l.t_cook is null then l.t_wish end,
      'their_thumb_path', tt.path,
      'their_thumb_url', tt.url,
      'my_cook_id', l.m_cook,
      'my_wish_id', case when l.m_cook is null then l.m_wish end,
      'my_thumb_path', mt.path,
      'my_thumb_url', mt.url,
      'at', l.at
    ) order by l.pos) as lines
    from line l
    cross join lateral private.card_item_thumb(l.t_cook, l.t_ancestors) tt
    cross join lateral private.card_item_thumb(l.m_cook, l.m_ancestors) mt
    group by l.friend_id
  ),
  av as materialized (select private.avatar_map(v_friends) as m)
  select
    f.id,
    i.display_name,
    i.bio,
    av.m ->> f.id::text,
    coalesce(pr.mute_feed, false),
    coalesce(pr.mute_look_invites, false),
    coalesce(card.lines, '[]'::jsonb)
  from unnest(v_friends) f(id)
  cross join av
  join public.user_identities i on i.user_id = f.id
  join public.friendships fr on fr.user_low_id = least(v_user, f.id) and fr.user_high_id = greatest(v_user, f.id)
  left join public.friend_preferences pr on pr.user_id = v_user and pr.friend_id = f.id
  left join card on card.friend_id = f.id
  left join news on news.friend_id = f.id
  -- 照他最新的一件事排，只看他那一邊：我做了什麼不會讓卡片往上跑
  order by coalesce(pr.mute_feed, false), news.at desc nulls last, fr.accepted_at desc, f.id;
end;
$$;
revoke all on function public.my_friend_cards() from public, anon, service_role;
grant execute on function public.my_friend_cards() to authenticated;
