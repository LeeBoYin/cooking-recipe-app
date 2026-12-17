-- 推播只送給「那次登入還在」的手機：subscribe_push 記下登入（JWT 的 session_id），push_prepare 過濾。
-- 登出（這台或所有裝置）時 Supabase 會刪掉 auth.sessions 的列，這裡直接刪列模擬。
-- A 通知的接收者，有兩支手機（兩次登入）；B 是 A 的好友；C 是換到 A 手機上登入的人。
begin;
select plan(10);

select tests.create_user('a@zhusha.test') as a \gset
select tests.create_user('b@zhusha.test') as b \gset
select tests.create_user('c@zhusha.test') as c \gset

insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at) values
  (least(:'a'::uuid, :'b'::uuid), greatest(:'a'::uuid, :'b'::uuid), 'accepted', :'a', 'invite', now());

select gen_random_uuid() as s1 \gset
select gen_random_uuid() as s2 \gset
select gen_random_uuid() as s3 \gset
insert into auth.sessions (id, user_id, created_at, updated_at) values
  (:'s1', :'a', now(), now()),
  (:'s2', :'a', now(), now());

-- 用某一次登入的身分訂閱
create function tests.subscribe_in(p_user uuid, p_session uuid, p_endpoint text) returns void language plpgsql as $$
begin
  perform tests.login_as(p_user);
  perform set_config('request.jwt.claims',
    jsonb_strip_nulls(jsonb_build_object('sub', p_user, 'role', 'authenticated', 'session_id', p_session))::text, true);
  perform public.subscribe_push(p_endpoint, repeat('p', 87), repeat('a', 22), 'ios');
  perform tests.logout();
end $$;

select tests.subscribe_in(:'a', :'s1', 'https://push.example.test/phone-1');
select tests.subscribe_in(:'a', :'s2', 'https://push.example.test/phone-2');

-- 一則給 A 的通知
select private.uuid_v7() as va \gset
insert into public.versions (id, user_id, venue_user_id) values (:'va', :'a', :'a');
select private.uuid_v7() as ca \gset
insert into public.cooks (id, user_id, version_id, title, cooked_on, status, visibility, published_at)
  values (:'ca', :'a', :'va', 'A的紅燒肉', '2026-11-20', 'published', 'friends', now());
insert into public.wishes (id, user_id, title, source_cook_id, shared_to_feed)
  values (private.uuid_v7(), :'b', '紅燒肉', :'ca', true);
select id as nid from public.notifications where user_id = :'a' order by created_at desc limit 1 \gset

-- 會送到哪幾支手機
create function tests.push_targets(p_nid uuid) returns text language sql as $$
  select coalesce(string_agg(split_part(e ->> 'endpoint', '/', 4), ',' order by e ->> 'endpoint'), '')
  from jsonb_array_elements(public.push_prepare(p_nid) -> 'subscriptions') e
$$;

select is((select session_id from public.push_subscriptions where endpoint like '%/phone-1'), :'s1'::uuid, '訂閱記下是哪一次登入');
select is(tests.push_targets(:'nid'), 'phone-1,phone-2', '兩支手機都登入著：都送');

delete from auth.sessions where id = :'s1';
select is(tests.push_targets(:'nid'), 'phone-2', '登出的那支不送，另一支照送');
select is((select count(*)::int from public.push_subscriptions where user_id = :'a'), 2, '訂閱留著，不刪');

delete from auth.sessions where id = :'s2';
select is(public.push_prepare(:'nid'), null, '全部登出：不推');

-- 重新登入，打開 App 再寫一次訂閱
insert into auth.sessions (id, user_id, created_at, updated_at) values (:'s3', :'a', now(), now());
select tests.subscribe_in(:'a', :'s3', 'https://push.example.test/phone-1');
select is(tests.push_targets(:'nid'), 'phone-1', '重新登入後接回來');

-- 這次改版前的舊訂閱（沒有 session_id）：帳號還有任何登入就照送
update public.push_subscriptions set session_id = null where endpoint like '%/phone-2';
select is(tests.push_targets(:'nid'), 'phone-1,phone-2', '舊訂閱：帳號有登入就送');
delete from auth.sessions where user_id = :'a';
select is(public.push_prepare(:'nid'), null, '舊訂閱：帳號完全沒有登入就不送');

-- 限時的登入過期了也算沒有
insert into auth.sessions (id, user_id, created_at, updated_at, not_after) values (:'s1', :'a', now(), now(), now() - interval '1 minute');
select is(public.push_prepare(:'nid'), null, '過期的登入不算');

-- 手機讀不到 session_id
select tests.login_as(:'a');
select throws_ok($$select session_id from public.push_subscriptions$$, '42501', null, '手機讀不到 session_id');
select tests.logout();

select * from finish();
rollback;
