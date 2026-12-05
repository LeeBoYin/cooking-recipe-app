-- 2-31 動態上的想做帶 source_cook_id（從朋友的哪一筆紀錄收進來）：看得到那筆紀錄才給，備註仍然不給
-- A 把 B 的紀錄收進想做並分享；A–B、A–C、B–C 是好友；D 只是 A 的好友（看不到 B 的紀錄）
begin;
select plan(8);

select tests.create_user('a@zhusha.test') as a \gset
select tests.create_user('b@zhusha.test') as b \gset
select tests.create_user('c@zhusha.test') as c \gset
select tests.create_user('d@zhusha.test') as d \gset
select private.uuid_v7() as vb \gset
select private.uuid_v7() as cb \gset
select private.uuid_v7() as w1 \gset

insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at) values
  (least(:'a'::uuid, :'b'::uuid), greatest(:'a'::uuid, :'b'::uuid), 'accepted', :'a', 'invite', now()),
  (least(:'a'::uuid, :'c'::uuid), greatest(:'a'::uuid, :'c'::uuid), 'accepted', :'a', 'invite', now()),
  (least(:'b'::uuid, :'c'::uuid), greatest(:'b'::uuid, :'c'::uuid), 'accepted', :'b', 'invite', now()),
  (least(:'a'::uuid, :'d'::uuid), greatest(:'a'::uuid, :'d'::uuid), 'accepted', :'a', 'invite', now());

insert into public.versions (id, user_id, venue_user_id) values (:'vb', :'b', :'b');
insert into public.cooks (id, user_id, version_id, title, cooked_on, status, visibility, published_at) values
  (:'cb', :'b', :'vb', 'B的紅燒肉', '2026-11-20', 'published', 'friends', now() - interval '1 day');

select tests.login_as(:'a');
select public.add_wish(:'w1', '紅燒肉', '私人備註', null, null, :'cb', true, '想試試');
select tests.logout();

select tests.login_as(:'c');
select is((select wish ->> 'source_cook_id' from public.feed_page() where post_id = :'w1'), :'cb', 'feed_page：看得到那筆紀錄的朋友拿得到來源');
select is((select wish ->> 'source_cook_id' from public.post_card(:'w1')), :'cb', 'post_card：同上');
select is((select wish ? 'note' from public.feed_page() where post_id = :'w1'), false, '動態裡沒有備註');
select tests.logout();

select tests.login_as(:'d');
select is((select count(*)::int from public.feed_page() where post_id = :'w1'), 1, 'D 看得到那則想做');
select is((select wish ->> 'source_cook_id' from public.feed_page() where post_id = :'w1'), null, 'feed_page：看不到那筆紀錄就沒有來源');
select is((select wish ->> 'source_cook_id' from public.post_card(:'w1')), null, 'post_card：同上');
select tests.logout();

select tests.login_as(:'a');
select is((select wish ->> 'source_cook_id' from public.feed_page() where post_id = :'w1'), :'cb', '自己看得到那筆紀錄時也給');
select is((select wish ->> 'cooked_title' from public.feed_page() where post_id = :'w1'), null, '原本的欄位照舊');
select tests.logout();

select * from finish();
rollback;
