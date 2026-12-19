-- 2-105 朋友卡片的兩行改成他自己最近的兩件事（02 I〈朋友卡片〉；16）
-- 只改寫函式本體：回傳欄位與 kind 的值不變，前一版 App 照常讀；不動資料表與資料。
-- shared_dishes 與 private.friend_dish_pairs 不變，這裡不再用後者。

---------------------------------------------------------------------------
-- 「我和朋友」頁的朋友卡片
---------------------------------------------------------------------------
-- lines 是 0～2 行、有順序的 jsonb 陣列，兩行都是他那一邊的事，新的在前，不是同一道菜。每行：
--   kind：和我有關時是 they_cooked_i_want、i_cooked_they_want、both_cooked、both_want，否則 cooked、wants
--   dish_name、their_cook_id／their_wish_id（他那一筆）、my_cook_id／my_wish_id（和那一筆同一道的我的一筆）、
--   their_thumb_path／their_thumb_url、my_thumb_path／my_thumb_url（照片路徑，沒有照片才給祖先的縮圖網址）、
--   at（他那一筆的時間，和我做了什麼無關）
create or replace function public.my_friend_cards()
returns table (
  friend_id uuid, display_name text, bio text, avatar_path text, muted boolean, look_muted boolean, lines jsonb,
  joined_at timestamptz  -- 加入煮啥的時間；沒寫自我介紹時顯示
)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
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
  -- 他那一邊的每一件事：看得到的已發佈紀錄，和分享中的想做。
  -- v_shown 都是打得開的好友，看得到的條件直接寫（和 can_view_cook、can_view_post 對好友的判斷相同）
  theirs as materialized (
    select c.user_id as friend_id, c.id as key, c.id as cook_id, null::uuid as wish_id,
           c.title, true as done, c.published_at as at
    from public.cooks c
    where c.user_id = any (v_shown)
      and c.status = 'published' and c.deleted_at is null and c.purged_at is null and c.visibility = 'friends'
    union all
    -- 標成做過了、或寫出的紀錄還在的想做算做過；寫出的紀錄看得到時，那筆紀錄自己就在上面
    select w.user_id, w.id, null, w.id, w.title, w.done_at is not null or ck.id is not null,
           coalesce(w.done_at, wp.published_at, w.created_at)
    from public.wishes w
    left join public.posts wp on wp.id = w.id
    left join public.cooks ck on ck.id = w.cooked_cook_id
      and ck.status = 'published' and ck.deleted_at is null and ck.purged_at is null
    where w.user_id = any (v_shown) and w.deleted_at is null and w.shared_to_feed
      and (ck.id is null or ck.visibility <> 'friends')
  ),
  first_item as materialized (
    select distinct on (t.friend_id) t.*
    from theirs t
    order by t.friend_id, t.at desc, t.done desc, t.cook_id nulls last, t.key desc
  ),
  -- 他的事裡和第 1 行同一道菜的。只拿第 1 行那一筆去比，不把他全部的事兩兩比
  same_dish as materialized (
    select f.friend_id, coalesce(p.other_cook_id, p.other_wish_id) as key
    from private.match_pairs(
      array(
        select mi from private.match_items mi where mi.cook_id in (select f.key from first_item f)
        union all
        select mi from private.match_items mi where mi.wish_id in (select f.key from first_item f)
      ),
      v_shown
    ) p
    join first_item f on f.key = coalesce(p.cook_id, p.wish_id)
  ),
  second_item as materialized (
    select distinct on (t.friend_id) t.*
    from theirs t
    join first_item f on f.friend_id = t.friend_id and f.key <> t.key
    where not exists (select 1 from same_dish s where s.friend_id = t.friend_id and s.key = t.key)
    order by t.friend_id, t.at desc, t.done desc, t.cook_id nulls last, t.key desc
  ),
  item as materialized (
    select 1 as pos, f.* from first_item f
    union all
    select 2, s.* from second_item s
  ),
  -- 這兩行各自對到我的哪些（我自己全部的：含只有自己看的紀錄、沒分享的想做）。
  -- 一行一行比，關係才不會拿他同一道菜的另一筆來寫
  hit as materialized (
    select coalesce(p.cook_id, p.wish_id) as their_key, coalesce(p.other_cook_id, p.other_wish_id) as my_key
    from private.match_pairs(
      array(
        select mi from private.match_items mi where mi.cook_id in (select i.key from item i)
        union all
        select mi from private.match_items mi where mi.wish_id in (select i.key from item i)
      ),
      array[v_user]
    ) p
  ),
  mine as (
    select h.their_key, c.id as key, c.id as cook_id, null::uuid as wish_id, true as done, c.published_at as at
    from hit h
    join public.cooks c on c.id = h.my_key
    where c.user_id = v_user and c.status = 'published' and c.deleted_at is null and c.purged_at is null
    union all
    select h.their_key, w.id, ck.id, w.id, w.done_at is not null or ck.id is not null,
           coalesce(ck.published_at, w.done_at, wp.published_at, w.created_at)
    from hit h
    join public.wishes w on w.id = h.my_key
    left join public.posts wp on wp.id = w.id and w.shared_to_feed
    left join public.cooks ck on ck.id = w.cooked_cook_id
      and ck.status = 'published' and ck.deleted_at is null and ck.purged_at is null
    where w.user_id = v_user and w.deleted_at is null
  ),
  -- 做過的優先（做過也想做算做過），再挑最近的
  my_best as (
    select distinct on (m.their_key) m.*
    from mine m
    order by m.their_key, m.done desc, m.at desc, m.cook_id nulls last, m.key desc
  ),
  card as (
    select i.friend_id, jsonb_agg(jsonb_build_object(
      'kind', case
        when m.key is null then case when i.done then 'cooked' else 'wants' end
        when i.done and m.done then 'both_cooked'
        when i.done then 'they_cooked_i_want'
        when m.done then 'i_cooked_they_want'
        else 'both_want'
      end,
      'dish_name', i.title,
      'their_cook_id', i.cook_id,
      'their_wish_id', i.wish_id,
      'their_thumb_path', tt.path,
      'their_thumb_url', tt.url,
      'my_cook_id', m.cook_id,
      'my_wish_id', case when m.cook_id is null then m.wish_id end,
      'my_thumb_path', mt.path,
      'my_thumb_url', mt.url,
      'at', i.at
    ) order by i.pos) as lines
    from item i
    left join my_best m on m.their_key = i.key
    -- 祖先只查挑出來的這幾筆
    cross join lateral private.card_item_thumb(
      i.cook_id,
      case
        when i.cook_id is not null then
          array(select s.ancestor_id from public.cook_sources s where s.cook_id = i.cook_id and s.kind = 'ancestor')
        else array(select w.ancestor_id from public.wishes w where w.id = i.wish_id and w.ancestor_id is not null)
      end
    ) tt
    cross join lateral private.card_item_thumb(
      m.cook_id,
      case
        when m.cook_id is not null then
          array(select s.ancestor_id from public.cook_sources s where s.cook_id = m.cook_id and s.kind = 'ancestor')
        else array(select w.ancestor_id from public.wishes w where w.id = m.wish_id and w.ancestor_id is not null)
      end
    ) mt
    group by i.friend_id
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
  left join first_item latest on latest.friend_id = f.id
  -- 照他最新的一件事排，只看他那一邊：我做了什麼不會讓卡片往上跑
  order by coalesce(pr.mute_feed, false), latest.at desc nulls last, fr.accepted_at desc, f.id;
end;
$$;
