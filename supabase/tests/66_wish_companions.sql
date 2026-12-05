-- 2-32 我也想做與誰也想做、誰做過
-- a 分享了有網址的想做 W1；b 有同網址分享的想做；c 同網址但沒分享；f 同網址分享但不是 a 的好友；g 同網址分享但被 a 封鎖；
-- d 的紀錄參考了同網址；h（a 的朋友 b 當場地、a 不認識）的紀錄也參考同網址；
-- e 從 W1 按「我也想做」（沒有網址）；m 同一則、已標成做過了（沒寫紀錄）
begin;
select plan(24);

select tests.create_user('a@zhusha.test') as a \gset
select tests.create_user('b@zhusha.test') as b \gset
select tests.create_user('c@zhusha.test') as c \gset
select tests.create_user('d@zhusha.test') as d \gset
select tests.create_user('e@zhusha.test') as e \gset
select tests.create_user('f@zhusha.test') as f \gset
select tests.create_user('g@zhusha.test') as g \gset
select tests.create_user('h@zhusha.test') as h \gset
select tests.create_user('m@zhusha.test') as m \gset
select private.uuid_v7() as an1 \gset
select private.uuid_v7() as w1 \gset
select private.uuid_v7() as w2 \gset
select private.uuid_v7() as w3 \gset
select private.uuid_v7() as w4 \gset
select private.uuid_v7() as w5 \gset
select private.uuid_v7() as w6 \gset
select private.uuid_v7() as w7 \gset
select private.uuid_v7() as w8 \gset
select private.uuid_v7() as vd \gset
select private.uuid_v7() as cd \gset
select private.uuid_v7() as vh \gset
select private.uuid_v7() as ch \gset

insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at)
select least(:'a'::uuid, x), greatest(:'a'::uuid, x), 'accepted', :'a', 'invite', now()
from (values (:'b'::uuid), (:'c'::uuid), (:'d'::uuid), (:'e'::uuid), (:'g'::uuid), (:'m'::uuid)) v(x);
insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at) values
  (least(:'b'::uuid, :'e'::uuid), greatest(:'b'::uuid, :'e'::uuid), 'accepted', :'b', 'invite', now());
insert into public.blocks (user_id, blocked_user_id) values (:'a', :'g');

insert into public.ancestors (id, key, url, kind, domain, fetch_status) values
  (:'an1', 'web:example.com/gt', 'https://example.com/gt', 'article', 'example.com', 'ok');

insert into public.wishes (id, user_id, title, note, ancestor_id, shared_to_feed, created_at) values
  (:'w1', :'a', '薑母鴨', 'A的私人備註', :'an1', true, now() - interval '6 hours'),
  (:'w2', :'b', '薑母鴨', 'B的私人備註', :'an1', true, now() - interval '5 hours'),
  (:'w3', :'c', '薑母鴨', null, :'an1', false, now() - interval '4 hours'),
  (:'w4', :'f', '薑母鴨', null, :'an1', true, now() - interval '3 hours'),
  (:'w5', :'g', '薑母鴨', null, :'an1', true, now() - interval '2 hours');
-- m：從 W1 來的，標成做過了但沒寫紀錄
insert into public.wishes (id, user_id, title, source_wish_id, shared_to_feed, done_at, created_at) values
  (:'w6', :'m', '薑母鴨', :'w1', true, now(), now() - interval '1 hours');

-- d 的紀錄參考同網址；h 的紀錄也是，場地是 b（a 看得到、但 a 不認識 h）
insert into public.versions (id, user_id, venue_user_id) values (:'vd', :'d', :'d'), (:'vh', :'h', :'b');
insert into public.cooks (id, user_id, version_id, title, cooked_on, status, visibility, published_at) values
  (:'cd', :'d', :'vd', 'D的薑母鴨', '2026-11-20', 'published', 'friends', now()),
  (:'ch', :'h', :'vh', 'H的薑母鴨', '2026-11-21', 'published', 'friends', now());
insert into public.cook_sources (cook_id, kind, ancestor_id) values (:'cd', 'ancestor', :'an1'), (:'ch', 'ancestor', :'an1');

-- e 從 W1 按我也想做：舊參數與新參數
select tests.login_as(:'e');
select public.add_wish(:'w7', '薑母鴨', '備註', null, null, null, true, '我也要', :'w1');
select tests.logout();

-- 看得到：a 看自己的 W1
select tests.login_as(:'a');
select is((select array_agg(display_name order by display_name) from public.wish_companions(:'w1') where kind = 'also' and user_id is not null),
  array['b', 'e'], 'a：也想做是 b 和 e（c 沒分享、f 不是好友、g 被封鎖都不列）');
select is((select count(*)::int from public.wish_companions(:'w1') where kind = 'also'), 2, 'a：也想做兩人');
select is((select count(*)::int from public.wish_companions(:'w1') where kind = 'cooked'), 3, 'a：做過三人（d、h、m）');
select is((select cook_id from public.wish_companions(:'w1') where user_id = :'d'), :'cd', 'd 做過：帶看得到的那筆紀錄');
select is((select cook_id from public.wish_companions(:'w1') where kind = 'cooked' and display_name = 'm'), null, 'm 只標成做過了：沒有紀錄可點');
select is((select level from public.wish_companions(:'w1') where cook_id = :'ch'), 'anonymous', 'h 距離太遠：匿名');
select is((select user_id::text || coalesce(display_name, '') from public.wish_companions(:'w1') where cook_id = :'ch'), null, 'h：不回 user_id 與名字');
select is((select count(*)::int from public.wish_companions(:'w1') where user_id in (:'c', :'f', :'g', :'a')), 0, '沒分享的、陌生人、封鎖的、自己都不在名單');
select is((select to_jsonb(r) ? 'note' from public.wish_companions(:'w1') r limit 1), false, '名單沒有備註');

-- feed_page 與 post_card
select is((select (wish ->> 'also_count')::int from public.post_card(:'w1')), 2, 'post_card：also_count');
select is((select (wish ->> 'cooked_count')::int from public.post_card(:'w1')), 3, 'post_card：cooked_count');
select is((select wish ->> 'already_mine' from public.post_card(:'w1')), 'false', '自己的那則：沒有別的自己的想做在同一則裡');
select tests.logout();

select tests.login_as(:'b');
select is((select (wish ->> 'also_count')::int from public.feed_page() where post_id = :'w1'), 1, 'b 看 W1：也想做 e（e 是 b 的朋友；不含自己和作者 a；m 不是 b 的朋友看不到）');
select is((select wish ->> 'also_name' from public.feed_page() where post_id = :'w1'), 'e', 'b 看 W1：名字是 e');
select is((select wish ->> 'already_mine' from public.feed_page() where post_id = :'w1'), 'true', 'b 已有同網址的想做');
select is((select wish ? 'note' from public.feed_page() where post_id = :'w1'), false, '動態裡沒有備註');
select tests.logout();

select tests.login_as(:'d');
select is((select wish ->> 'already_mine' from public.feed_page() where post_id = :'w1'), 'false', 'd 還沒有同一則：already_mine 為假');
select tests.logout();

-- 看不到那則的人
select tests.login_as(:'f');
select is((select count(*)::int from public.wish_companions(:'w1')), 0, 'f 不是 a 的好友：零列');
select tests.logout();
select tests.login_as(:'g');
select is((select count(*)::int from public.wish_companions(:'w1')), 0, 'g 被封鎖：零列');
select tests.logout();

-- add_wish：來源不合格
select tests.login_as(:'e');
select throws_ok(format($$select public.add_wish(%L, 'x', null, null, null, null, false, null, %L)$$, :'w8', :'w3'),
  '23514', 'source_invalid', '來源沒分享：source_invalid');
select throws_ok(format($$select public.add_wish(%L, 'x', null, null, null, null, false, null, %L)$$, :'w8', :'w7'),
  '23514', 'source_invalid', '來源是自己的：source_invalid');
select lives_ok(format($$select public.add_wish(%L, '舊版呼叫', null, null, null, null, false, null)$$, :'w8'), '舊參數（8 個）照常能用');
select tests.logout();

-- 通知：e 按我也想做 → a 收到 wish_your_cook，post_id 是 W1；只一則
select is((select count(*)::int from public.notifications where user_id = :'a' and type = 'wish_your_cook' and post_id = :'w1' and actor_ids = array[:'e'::uuid]), 1,
  '通知：a 收到 e 也想做');
select tests.login_as(:'a');
select is((select post_kind || ':' || post_title from public.my_notifications() where post_id = :'w1' limit 1), 'wish:薑母鴨', '通知中心：post_kind 是 wish，帶菜名');
select tests.logout();

select * from finish();
rollback;
