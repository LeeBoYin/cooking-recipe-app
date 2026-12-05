-- 2-04 動態：feed_page 的可見範圍、不看動態、排序（同一天跟我有關的先、連發的往下排）、分頁游標
-- A 是看的人；好友 A–B、A–C（C 設了不看動態）；D 不認識；A 做過一道菜 X，所以 B 做的 X 要往前排。
begin;
select plan(22);

select tests.create_user('a@zhusha.test') as a \gset
select tests.create_user('b@zhusha.test') as b \gset
select tests.create_user('c@zhusha.test') as c \gset
select tests.create_user('d@zhusha.test') as d \gset
select tests.create_user('e@zhusha.test') as e \gset

create temp table u as select :'a'::uuid as a, :'b'::uuid as b, :'c'::uuid as c, :'d'::uuid as d;
grant select on u to public;

insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at) values
  (least(:'a'::uuid, :'b'::uuid), greatest(:'a'::uuid, :'b'::uuid), 'accepted', :'a', 'invite', now()),
  (least(:'a'::uuid, :'c'::uuid), greatest(:'a'::uuid, :'c'::uuid), 'accepted', :'a', 'invite', now());
insert into public.friend_preferences (user_id, friend_id, mute_feed) values (:'a', :'c', true);

select id as dish_x from public.dishes order by id limit 1 \gset
select id as dish_y from public.dishes order by id offset 1 limit 1 \gset

select private.uuid_v7() as va \gset
select private.uuid_v7() as vb_x \gset
select private.uuid_v7() as vb_y \gset
select private.uuid_v7() as vc \gset
select private.uuid_v7() as vd \gset
insert into public.versions (id, user_id, dish_id, dish_matched_by, venue_user_id) values
  (:'va', :'a', :'dish_x', 'dictionary', :'a'),
  (:'vb_x', :'b', :'dish_x', 'dictionary', :'b'),
  (:'vb_y', :'b', :'dish_y', 'dictionary', :'b'),
  (:'vc', :'c', null, null, :'c'),
  (:'vd', :'d', null, null, :'d');

-- 同一天（台北時間）：中午 12 點起，B 連發四筆；A 自己一筆私人、一筆朋友可見
select private.uuid_v7() as b1 \gset
select private.uuid_v7() as b2 \gset
select private.uuid_v7() as b3 \gset
select private.uuid_v7() as b4 \gset
select private.uuid_v7() as b_priv \gset
select private.uuid_v7() as a_priv \gset
select private.uuid_v7() as c1 \gset
select private.uuid_v7() as d1 \gset
select private.uuid_v7() as b_old \gset
insert into public.cooks (id, user_id, version_id, title, cooked_on, status, visibility, published_at) values
  (:'b1', :'b', :'vb_y', 'B一', '2026-11-20', 'published', 'friends', timestamptz '2026-11-20 12:00+08'),
  (:'b2', :'b', :'vb_y', 'B二', '2026-11-20', 'published', 'friends', timestamptz '2026-11-20 12:10+08'),
  (:'b3', :'b', :'vb_y', 'B三', '2026-11-20', 'published', 'friends', timestamptz '2026-11-20 12:20+08'),
  (:'b4', :'b', :'vb_x', 'B相關', '2026-11-20', 'published', 'friends', timestamptz '2026-11-20 08:00+08'),
  (:'b_priv', :'b', :'vb_y', 'B私人', '2026-11-20', 'published', 'private', timestamptz '2026-11-20 13:00+08'),
  (:'a_priv', :'a', :'va', 'A私人', '2026-11-20', 'published', 'private', timestamptz '2026-11-20 07:00+08'),
  (:'c1', :'c', :'vc', 'C不看', '2026-11-20', 'published', 'friends', timestamptz '2026-11-20 09:00+08'),
  (:'d1', :'d', :'vd', 'D陌生', '2026-11-20', 'published', 'friends', timestamptz '2026-11-20 09:30+08'),
  (:'b_old', :'b', :'vb_y', 'B前一天', '2026-11-19', 'published', 'friends', timestamptz '2026-11-19 20:00+08');
insert into public.cooks (id, user_id, title, cooked_on) values (private.uuid_v7(), :'b', 'B草稿', '2026-11-20');

-- 想做：B 分享、B 沒分享、A 自己分享
select private.uuid_v7() as w_b \gset
select private.uuid_v7() as w_b2 \gset
select private.uuid_v7() as w_a \gset
insert into public.wishes (id, user_id, title, shared_to_feed, created_at) values
  (:'w_b', :'b', 'B想做', true, timestamptz '2026-11-19 21:00+08'),
  (:'w_b2', :'b', 'B沒分享', false, timestamptz '2026-11-19 21:30+08'),
  (:'w_a', :'a', 'A想做', true, timestamptz '2026-11-19 19:00+08');
update public.posts set published_at = timestamptz '2026-11-19 21:00+08' where id = :'w_b';
update public.posts set published_at = timestamptz '2026-11-19 19:00+08' where id = :'w_a';

---------------------------------------------------------------------------
-- 權限
---------------------------------------------------------------------------
set local role anon;
select throws_ok($$select * from public.feed_page()$$, '42501', null, '匿名不能讀動態');
reset role;

-- 這個檔案測「跟我有關的先」的規則；新帳號預設照時間（見 60），所以先把 A 設成 related
update public.user_settings set feed_order = 'related' where user_id = :'a';

select tests.login_as(:'a');
select throws_ok($$select * from public.feed_page(now(), null)$$, '22023', null, '游標只給一半會擋下');

---------------------------------------------------------------------------
-- 內容與排序
---------------------------------------------------------------------------
create function pg_temp.titles(p_limit int default 50) returns text[] language sql as $$
  select array_agg(coalesce(cook ->> 'title', wish ->> 'title') order by ord)
  from (select row_number() over () as ord, * from public.feed_page(null, null, p_limit)) t
$$;

select is(
  pg_temp.titles(),
  array['B相關', 'B一', 'A私人', 'B三', 'B二', 'B想做', 'B前一天', 'A想做']::text[],
  '同一天：跟我有關的（同一道菜）先，同一個人當天的第三筆起往下排；前一天的在後面'
);
select ok(not ('C不看' = any (pg_temp.titles())), '不看動態的朋友不出現');
select ok(not ('D陌生' = any (pg_temp.titles())), '陌生人不出現');
select ok(not ('B私人' = any (pg_temp.titles())), '朋友設只有自己看的不出現');
select ok(not ('B草稿' = any (pg_temp.titles())), '草稿不出現');
select ok(not ('B沒分享' = any (pg_temp.titles())), '沒分享的想做不出現');
select ok('A私人' = any (pg_temp.titles()), '自己只有自己看的紀錄看得到');
select ok('A想做' = any (pg_temp.titles()), '自己分享出去的想做看得到');
select ok(not (select bool_or(has_more) from public.feed_page(null, null, 50)), '一頁取得完時 has_more 是 false');

-- 分頁：每頁 3 筆，游標用這一頁最舊的一筆
select is((select count(*)::int from public.feed_page(null, null, 3)), 3, '一頁照 limit 給');
select ok((select bool_and(has_more) from public.feed_page(null, null, 3)), '還有下一頁時 has_more 是 true');
select is(
  (select count(*)::int from public.feed_page(
    (select min(published_at) from public.feed_page(null, null, 3)),
    (select post_id from public.feed_page(null, null, 3) order by published_at, post_id limit 1),
    50)),
  5,
  '用上一頁最舊的一筆當游標，接著取剩下的 5 筆'
);

-- 回傳格式依 kind 分開
select ok(
  (select bool_and((kind = 'cook') = (cook is not null) and (kind = 'wish') = (wish is not null)) from public.feed_page(null, null, 50)),
  'cook 欄位只在紀錄有值、wish 欄位只在想做有值'
);
select is((select author_name from public.feed_page(null, null, 50) where cook ->> 'title' = 'B一'), 'b', '帶作者暱稱');
select is((select jsonb_typeof(cook -> 'photos') from public.feed_page(null, null, 50) where cook ->> 'title' = 'B一'), 'array', '紀錄帶照片陣列');

-- 取消不看動態後 C 的紀錄出現
select public.set_friend_muted(:'c', false);
select ok('C不看' = any (pg_temp.titles()), '取消不看動態後朋友的紀錄出現');

-- 刪除的紀錄不出現
select tests.logout();
update public.cooks set deleted_at = now() where id = :'b1';
select tests.login_as(:'a');
select ok(not ('B一' = any (pg_temp.titles())), '刪除的紀錄不出現');

-- 封鎖之後互不可見
select public.block_user(:'b');
select is((select count(*)::int from public.feed_page(null, null, 50) where author_id = :'b'), 0, '封鎖之後看不到對方的動態');

-- 沒有朋友的人：只有自己的紀錄；什麼都沒有的人：空
select tests.login_as(:'d');
select is(pg_temp.titles(), array['D陌生']::text[], '沒有朋友時只看到自己的紀錄');
select tests.login_as(:'e');
select is((select count(*)::int from public.feed_page()), 0, '什麼都沒有時是空的');

select * from finish();
rollback;
