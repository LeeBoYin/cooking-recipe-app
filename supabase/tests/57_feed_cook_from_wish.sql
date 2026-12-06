-- 動態：從想做做出來的紀錄帶 from_wish 與 from_wish_title（想做的菜名；只有看得到那則想做的人才知道）
-- A 起頭；好友 A–B；C 是 A 的好友、但 B 看不到的另一位（這裡用 D：誰都不認識）
begin;
select plan(10);

select tests.create_user('a@zhusha.test') as a \gset
select tests.create_user('b@zhusha.test') as b \gset
select private.uuid_v7() as va \gset
select private.uuid_v7() as c1 \gset
select private.uuid_v7() as c2 \gset
select private.uuid_v7() as w1 \gset
select private.uuid_v7() as w2 \gset

insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at) values
  (least(:'a'::uuid, :'b'::uuid), greatest(:'a'::uuid, :'b'::uuid), 'accepted', :'a', 'invite', now());

select tests.login_as(:'a');
select public.add_wish(:'w1', '薑母鴨', null, null, null, null, true, null);
select public.add_wish(:'w2', '滷肉飯', null);
select tests.logout();

insert into public.versions (id, user_id, venue_user_id) values (:'va', :'a', :'a');
insert into public.cooks (id, user_id, version_id, title, cooked_on, status, visibility, published_at, wish_id) values
  (:'c1', :'a', :'va', '薑母鴨', '2026-11-20', 'published', 'friends', now() - interval '2 days', :'w1'),
  (:'c2', :'a', :'va', '滷肉飯', '2026-11-21', 'published', 'friends', now() - interval '1 day', :'w2');

select tests.login_as(:'b');
select is((select (cook ->> 'from_wish')::boolean from public.feed_page() where post_id = :'c1'), true, '想做有分享：朋友看到從想做來的');
select is((select (cook ->> 'from_wish')::boolean from public.feed_page() where post_id = :'c2'), false, '想做沒分享：朋友不知道');
select is((select cook ->> 'from_wish_title' from public.feed_page() where post_id = :'c1'), '薑母鴨', '想做有分享：朋友拿得到想做的菜名');
select is((select cook ->> 'from_wish_title' from public.feed_page() where post_id = :'c2'), null, '想做沒分享：沒有菜名');
select tests.logout();

select tests.login_as(:'a');
select is((select (cook ->> 'from_wish')::boolean from public.feed_page() where post_id = :'c2'), true, '自己的紀錄一律給');
select is((select cook ->> 'from_wish_title' from public.feed_page() where post_id = :'c2'), '滷肉飯', '自己的紀錄也給想做的菜名');
select public.set_wish_shared(:'w1', false);
select tests.logout();

select tests.login_as(:'b');
select is((select (cook ->> 'from_wish')::boolean from public.feed_page() where post_id = :'c1'), false, '取消分享想做之後朋友不知道');
select is((select cook ->> 'from_wish_title' from public.feed_page() where post_id = :'c1'), null, '取消分享想做之後沒有菜名');
select tests.logout();

update public.cooks set wish_id = null where id = :'c1';
select tests.login_as(:'a');
select is((select (cook ->> 'from_wish')::boolean from public.feed_page() where post_id = :'c1'), false, '不是從想做來的');
select is((select count(*)::int from public.feed_page() where kind = 'cook'), 2, '兩筆紀錄都在動態');
select tests.logout();

select * from finish();
rollback;
