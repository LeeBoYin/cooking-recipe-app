-- 想做動態的來源名字：從朋友的想做、朋友的紀錄收進來的想做，看得到來源的人才拿得到來源作者
-- b 分享想做 WB、發佈紀錄 CB；a 從 WB 按「我也想做」（分享）、從 CB 收進想做（分享）
-- a–b、a–c、b–c、a–d 是好友：c 認識 a 和 b，d 只認識 a
begin;
select plan(10);

select tests.create_user('a@zhusha.test') as a \gset
select tests.create_user('b@zhusha.test') as b \gset
select tests.create_user('c@zhusha.test') as c \gset
select tests.create_user('d@zhusha.test') as d \gset
select private.uuid_v7() as wb \gset
select private.uuid_v7() as wa \gset
select private.uuid_v7() as wc \gset
select private.uuid_v7() as vb \gset
select private.uuid_v7() as cb \gset

insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at) values
  (least(:'a'::uuid, :'b'::uuid), greatest(:'a'::uuid, :'b'::uuid), 'accepted', :'a', 'invite', now()),
  (least(:'a'::uuid, :'c'::uuid), greatest(:'a'::uuid, :'c'::uuid), 'accepted', :'a', 'invite', now()),
  (least(:'b'::uuid, :'c'::uuid), greatest(:'b'::uuid, :'c'::uuid), 'accepted', :'b', 'invite', now()),
  (least(:'a'::uuid, :'d'::uuid), greatest(:'a'::uuid, :'d'::uuid), 'accepted', :'a', 'invite', now());

insert into public.versions (id, user_id, venue_user_id) values (:'vb', :'b', :'b');
insert into public.cooks (id, user_id, version_id, title, cooked_on, status, visibility, published_at) values
  (:'cb', :'b', :'vb', '紅燒肉', '2026-11-20', 'published', 'friends', now() - interval '1 day');

select tests.login_as(:'b');
select public.add_wish(:'wb', '薑母鴨', null, null, null, null, true, '想試試');
select tests.logout();

select tests.login_as(:'a');
select public.add_wish(:'wa', '薑母鴨', null, null, null, null, true, '我也要', :'wb');
select public.add_wish(:'wc', '紅燒肉', null, null, null, :'cb', true, null);
select tests.logout();

select tests.login_as(:'c');
select is((select wish ->> 'source_wish_author_id' from public.feed_page() where post_id = :'wa'), :'b', '認識雙方：拿得到來源想做的作者');
select is((select wish ->> 'source_wish_author_name' from public.feed_page() where post_id = :'wa'),
  (select display_name from public.user_identities where user_id = :'b'), '名字是來源作者的名字');
select is((select wish ->> 'source_wish_author_id' from public.post_card(:'wa')), :'b', 'post_card：同上');
select is((select wish ->> 'source_cook_author_id' from public.feed_page() where post_id = :'wc'), :'b', '從朋友的紀錄收進來：拿得到紀錄作者');
select tests.logout();

select tests.login_as(:'d');
select is((select wish ->> 'source_wish_author_id' from public.feed_page() where post_id = :'wa'), null, '只認識 a：看不到來源想做，沒有名字');
select is((select wish ->> 'source_cook_author_id' from public.feed_page() where post_id = :'wc'), null, '只認識 a：看不到來源紀錄，沒有名字');
select is((select wish ->> 'source_wish_author_name' from public.post_card(:'wa')), null, 'post_card：同上');
select tests.logout();

select tests.login_as(:'b');
select is((select wish ->> 'source_wish_author_id' from public.feed_page() where post_id = :'wa'), :'b', '來源作者自己看：給自己的 id（畫面顯示「你」）');
select tests.logout();

-- 來源取消分享後，認識雙方的人也不再拿到名字
update public.wishes set shared_to_feed = false where id = :'wb';
select tests.login_as(:'c');
select is((select wish ->> 'source_wish_author_id' from public.feed_page() where post_id = :'wa'), null, '來源取消分享：沒有名字');
select is((select wish ->> 'source_cook_author_id' from public.feed_page() where post_id = :'wc'), :'b', '紀錄來源不受影響');
select tests.logout();

select * from finish();
rollback;
