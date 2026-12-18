-- 2-102 朋友卡片多回傳加入煮啥的時間（02 I〈朋友卡片〉；16）
-- 回傳欄位變了要先 drop 再建；只在最後加一欄，其他內容不變，前一版 App 照常讀。

---------------------------------------------------------------------------
-- 「我」頁的朋友卡片
---------------------------------------------------------------------------
-- lines 是 0～2 行、有順序的 jsonb 陣列，每行：
--   kind：they_cooked_i_want、i_cooked_they_want、both_cooked、both_want（你們之間），cooked、wants（他的近況）
--   dish_name、their_cook_id／their_wish_id、my_cook_id／my_wish_id、
--   their_thumb_path／their_thumb_url、my_thumb_path／my_thumb_url（照片路徑，沒有照片才給祖先的縮圖網址）、at
drop function public.my_friend_cards();
create function public.my_friend_cards()
returns table (
  friend_id uuid, display_name text, bio text, avatar_path text, muted boolean, look_muted boolean, lines jsonb,
  joined_at timestamptz  -- 加入煮啥的時間；沒寫自我介紹時顯示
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
    coalesce(card.lines, '[]'::jsonb),
    i.created_at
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
