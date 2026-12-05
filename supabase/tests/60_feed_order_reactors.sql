-- 2-24 動態的排序設定與誰按了反應：user_settings.feed_order、feed_page 照時間、post_reactors、post_social.reactor_count
-- A 起頭；好友 A–B、A–C、A–X（B、C、X 互相不認識，所以彼此是朋友的朋友）；D 誰都不認識。
begin;
select plan(34);

select tests.create_user('a@zhusha.test') as a \gset
select tests.create_user('b@zhusha.test') as b \gset
select tests.create_user('c@zhusha.test') as c \gset
select tests.create_user('x@zhusha.test') as x \gset
select tests.create_user('d@zhusha.test') as d \gset

insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at) values
  (least(:'a'::uuid, :'b'::uuid), greatest(:'a'::uuid, :'b'::uuid), 'accepted', :'a', 'invite', now()),
  (least(:'a'::uuid, :'c'::uuid), greatest(:'a'::uuid, :'c'::uuid), 'accepted', :'a', 'invite', now()),
  (least(:'a'::uuid, :'x'::uuid), greatest(:'a'::uuid, :'x'::uuid), 'accepted', :'a', 'invite', now());

select private.uuid_v7() as va \gset
select private.uuid_v7() as c1 \gset
select private.uuid_v7() as c2 \gset
select private.uuid_v7() as c3 \gset
select private.uuid_v7() as cp \gset

insert into public.versions (id, user_id, venue_user_id) values (:'va', :'a', :'a');
-- 同一個人同一個台北日的三筆：related 時第三筆（最晚的）往下排
insert into public.cooks (id, user_id, version_id, title, cooked_on, status, visibility, published_at) values
  (:'c1', :'a', :'va', '早餐', '2026-12-01', 'published', 'friends', '2026-12-01 10:00+08'),
  (:'c2', :'a', :'va', '午餐', '2026-12-01', 'published', 'friends', '2026-12-01 11:00+08'),
  (:'c3', :'a', :'va', '晚餐', '2026-12-01', 'published', 'friends', '2026-12-01 12:00+08'),
  (:'cp', :'a', :'va', '只有自己', '2026-12-02', 'published', 'private', '2026-12-02 12:00+08');

---------------------------------------------------------------------------
-- feed_order
---------------------------------------------------------------------------
select tests.login_as(:'b');
select is((select feed_order from public.user_settings where user_id = :'b'), 'time', '新帳號預設照時間');
select is((select array_agg(post_id order by ord) from (select post_id, row_number() over () as ord from public.feed_page()) q),
  array[:'c3', :'c2', :'c1']::uuid[], 'time：只看發佈時間，新的在前');
select lives_ok($$update public.user_settings set feed_order = 'related' where user_id = auth.uid()$$, '可以改成跟我有關的先');
select is((select feed_order from public.user_settings where user_id = :'b'), 'related', '跟我有關的先存起來了');
select is((select array_agg(post_id order by ord) from (select post_id, row_number() over () as ord from public.feed_page()) q),
  array[:'c2', :'c1', :'c3']::uuid[], 'related：同一天連發三筆，第三筆往下排');
select lives_ok($$update public.user_settings set feed_order = 'time' where user_id = auth.uid()$$, '可以改回照時間');
-- 游標：兩種排序共用同一種游標
select is((select array_agg(post_id order by ord) from (select post_id, row_number() over () as ord from public.feed_page(null, null, 2)) q),
  array[:'c3', :'c2']::uuid[], 'time：第一頁兩筆');
select is((select has_more from public.feed_page(null, null, 2) limit 1), true, 'time：還有下一頁');
select is((select array_agg(post_id) from public.feed_page('2026-12-01 11:00+08', :'c2', 2)), array[:'c1']::uuid[], 'time：用游標取下一頁');
select throws_ok($$update public.user_settings set feed_order = 'random' where user_id = auth.uid()$$, '23514', null, '不合法的排序值被擋');
select is((select array_agg(post_id order by ord) from (select post_id, row_number() over () as ord from public.feed_page()) q),
  array[:'c3', :'c2', :'c1']::uuid[], '改回 time 又照時間排');
select tests.logout();

-- 設定只影響自己：A 的排序沒變
select is((select feed_order from public.user_settings where user_id = :'a'), 'time', '別人的設定不受影響');

---------------------------------------------------------------------------
-- post_reactors
---------------------------------------------------------------------------
-- 反應：A、B 好好吃，A 也按了火候（同一個人兩種），C 按了火候，X 按了好好吃
insert into public.reactions (user_id, post_id, kind) values
  (:'a', :'c1', 'yummy'), (:'b', :'c1', 'yummy'), (:'a', :'c1', 'fire'), (:'c', :'c1', 'fire'), (:'x', :'c1', 'yummy');

select tests.login_as(:'b');
select is((select count(*)::int from public.post_reactors(:'c1')), 5, 'B 看到五筆反應');
select is((select level from public.post_reactors(:'c1') where user_id = :'b' and kind = 'yummy'), 'self', '自己是 self');
select is((select level from public.post_reactors(:'c1') where user_id = :'a' and kind = 'yummy'), 'named', '好友是 named');
select is((select level from public.post_reactors(:'c1') where user_id = :'c' and kind = 'fire'), 'named', '朋友的朋友（共同好友 A）是 named');
select is((select display_name from public.post_reactors(:'c1') where user_id = :'c'), 'c', '看得到身分的人帶名字');
select is((select reactor_count from public.post_social(array[:'c1'::uuid])), 4, 'reactor_count 是按了的人數（A 按兩種只算一人）');
select tests.logout();

-- X 不再是 A 的好友（反應留著）：對 B 來說是更遠的人
delete from public.friendships where user_low_id = least(:'a'::uuid, :'x'::uuid) and user_high_id = greatest(:'a'::uuid, :'x'::uuid);
select tests.login_as(:'b');
select is((select count(*)::int from public.post_reactors(:'c1')), 5, '看不到身分的人仍算在名單裡');
select is((select count(*)::int from public.post_reactors(:'c1') where level = 'anonymous'), 1, '更遠的人標成匿名');
select is((select count(*)::int from public.post_reactors(:'c1') where level = 'anonymous' and user_id is null and display_name is null), 1, '匿名的不回傳 user_id 與名字');
select is((select kind from public.post_reactors(:'c1') where level = 'anonymous'), 'yummy', '匿名的仍帶反應代碼');
select is((select count(distinct person)::int from public.post_reactors(:'c1')), 4, 'person 是同一個人的編號：四個人');
select is((select count(distinct person)::int from public.post_reactors(:'c1') where user_id = :'a'), 1, 'A 按了兩種，仍是同一個 person');
select is((select reactor_count from public.post_social(array[:'c1'::uuid])), 4, '匿名的也算進人數');

-- B 封鎖 C：互相不出現
select public.block_user(:'c');
select is((select count(*)::int from public.post_reactors(:'c1') where kind = 'fire'), 1, 'B 封鎖 C 之後，C 不在 B 的名單裡（只剩 A）');
select is((select reactor_count from public.post_social(array[:'c1'::uuid])), 3, '封鎖的人不算進人數');
select tests.logout();

select tests.login_as(:'c');
select is((select count(*)::int from public.post_reactors(:'c1') where user_id = :'b'), 0, 'C 的名單裡也沒有 B');
select tests.logout();

-- 看不到這則動態的人
select tests.login_as(:'d');
select throws_ok(format($$select * from public.post_reactors('%s')$$, :'c1'), 'P0002', 'post_not_found', '陌生人看不到這則動態');
select tests.logout();
select tests.login_as(:'b');
select throws_ok(format($$select * from public.post_reactors('%s')$$, :'cp'), 'P0002', 'post_not_found', '別人只有自己看的紀錄看不到');
select throws_ok(format($$select * from public.post_reactors('%s')$$, private.uuid_v7()), 'P0002', 'post_not_found', '不存在的動態');
select tests.logout();

-- 自己的動態：作者看得到所有人
select tests.login_as(:'a');
select is((select count(*)::int from public.post_reactors(:'c1') where level = 'self'), 2, '作者自己的兩筆是 self');
select lives_ok(format($$select * from public.post_reactors('%s')$$, :'cp'), '作者看得到自己只有自己看的紀錄的名單');
select tests.logout();

select throws_ok(format($$select * from public.post_reactors('%s')$$, :'c1'), null, null, '沒登入不能呼叫');

select * from finish();
rollback;
