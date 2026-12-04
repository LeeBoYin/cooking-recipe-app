-- 3-06b 推播：訂閱的權限（本人才讀寫自己的）、subscribe／unsubscribe、push_prepare／push_report（service_role）、
-- 通知建立後的派發不影響通知本身
-- A 通知的接收者；B 是 A 的好友；C 沒關係。
begin;
select plan(22);

select tests.create_user('a@zhusha.test') as a \gset
select tests.create_user('b@zhusha.test') as b \gset
select tests.create_user('c@zhusha.test') as c \gset

insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at) values
  (least(:'a'::uuid, :'b'::uuid), greatest(:'a'::uuid, :'b'::uuid), 'accepted', :'a', 'invite', now());

---------------------------------------------------------------------------
-- 訂閱
---------------------------------------------------------------------------
select tests.login_as(:'a');
select lives_ok(
  $$select public.subscribe_push('https://push.example.test/ep-a1', repeat('p', 87), repeat('a', 22), 'ios')$$,
  '本人可以訂閱');
select is((select count(*)::int from public.push_subscriptions), 1, '讀得到自己的訂閱');
select throws_ok(
  $$select p256dh from public.push_subscriptions$$, '42501', null, '訂閱的金鑰手機讀不到');
select throws_ok(
  $$insert into public.push_subscriptions (user_id, endpoint, p256dh, auth_secret, platform)
    values (auth.uid(), 'https://push.example.test/x', repeat('p', 87), repeat('a', 22), 'ios')$$,
  '42501', null, '手機不能直接寫入訂閱');
select throws_ok(
  $$select public.subscribe_push('http://push.example.test/ep', repeat('p', 87), repeat('a', 22), 'ios')$$,
  '23514', null, 'endpoint 一定要是 https');
select throws_ok(
  $$select public.subscribe_push('https://push.example.test/ep-x', repeat('p', 87), repeat('a', 22), 'windows')$$,
  '23514', null, '平台只能是 ios、android、desktop');
-- 同一個 endpoint 再訂閱：更新，不重複
select public.subscribe_push('https://push.example.test/ep-a1', repeat('q', 87), repeat('b', 22), 'ios');
select is((select count(*)::int from public.push_subscriptions), 1, '同一個 endpoint 不重複');
select tests.logout();

select tests.login_as(:'c');
select is((select count(*)::int from public.push_subscriptions), 0, '別人看不到我的訂閱');
delete from public.push_subscriptions;
select tests.logout();
select is((select count(*)::int from public.push_subscriptions), 1, '別人刪不掉我的訂閱');

-- 換帳號登入同一支手機：訂閱改歸現在的人
select tests.login_as(:'c');
select public.subscribe_push('https://push.example.test/ep-a1', repeat('q', 87), repeat('b', 22), 'ios');
select tests.logout();
select is((select user_id from public.push_subscriptions where endpoint = 'https://push.example.test/ep-a1'), :'c'::uuid, '同一支手機換帳號，訂閱歸現在的人');
select tests.login_as(:'c');
select public.unsubscribe_push('https://push.example.test/ep-a1');
select tests.logout();
select is((select count(*)::int from public.push_subscriptions), 0, '取消訂閱');

-- 每人最多 10 台
select tests.login_as(:'a');
select public.subscribe_push('https://push.example.test/many-' || g, repeat('p', 87), repeat('a', 22), 'android') from generate_series(1, 12) g;
select tests.logout();
select is((select count(*)::int from public.push_subscriptions where user_id = :'a'), 10, '每人最多 10 台');

delete from public.push_subscriptions;
select tests.login_as(:'a');
select public.subscribe_push('https://push.example.test/ep-a', repeat('p', 87), repeat('a', 22), 'ios');
select tests.logout();

---------------------------------------------------------------------------
-- 通知建立後的派發：沒設 Vault（本機測試的情況）時，有訂閱的人收到通知也不出錯
---------------------------------------------------------------------------
select private.uuid_v7() as va \gset
insert into public.versions (id, user_id, venue_user_id) values (:'va', :'a', :'a');
select private.uuid_v7() as ca \gset
insert into public.cooks (id, user_id, version_id, title, cooked_on, status, visibility, published_at)
  values (:'ca', :'a', :'va', 'A的紅燒肉', '2026-11-20', 'published', 'friends', now());
insert into public.wishes (id, user_id, title, source_cook_id, shared_to_feed)
  values (private.uuid_v7(), :'b', '紅燒肉', :'ca', true);
select is((select count(*)::int from public.notifications where user_id = :'a'), 1, '沒設 Vault 時通知照常建立');

select id as nid from public.notifications where user_id = :'a' order by created_at desc limit 1 \gset

---------------------------------------------------------------------------
-- push_prepare／push_report：只有 service_role
---------------------------------------------------------------------------
select tests.login_as(:'a');
select throws_ok($$select public.push_prepare(null)$$, '42501', null, '使用者不能呼叫 push_prepare');
select throws_ok($$select public.push_report('[]')$$, '42501', null, '使用者不能呼叫 push_report');
select tests.logout();

-- 模擬雲端：service_role 沒有任何資料表的預設權限
revoke all on all tables in schema public from service_role;
set local role service_role;
select is((public.push_prepare(:'nid') ->> 'type'), 'wish_your_cook', 'push_prepare：類型');
select is((public.push_prepare(:'nid') -> 'actor_names' ->> 0), 'b', 'push_prepare：看得到的朋友暱稱');
select is((public.push_prepare(:'nid') -> 'post_title') #>> '{}', 'A的紅燒肉', 'push_prepare：菜名');
select is(jsonb_array_length(public.push_prepare(:'nid') -> 'subscriptions'), 1, 'push_prepare：訂閱');
select is(public.push_prepare(private.uuid_v7()), null, 'push_prepare：通知不存在回 null');
-- 失敗累計、成功歸零、失效刪除
select public.push_report(jsonb_build_array(jsonb_build_object('id', (public.push_prepare(:'nid') -> 'subscriptions' -> 0 ->> 'id'), 'status', 'failed')));
reset role;
select is((select failure_count from public.push_subscriptions where user_id = :'a'), 1, '失敗累計一次');
set local role service_role;
select public.push_report(jsonb_build_array(jsonb_build_object('id', (public.push_prepare(:'nid') -> 'subscriptions' -> 0 ->> 'id'), 'status', 'gone')));
reset role;
select is((select count(*)::int from public.push_subscriptions where user_id = :'a'), 0, '404／410 的訂閱刪除');

select * from finish();
rollback;
