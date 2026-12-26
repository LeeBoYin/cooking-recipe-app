-- 2-129 好友邀請的共同好友，以及共同好友名字的順序
-- a 是看的人；m1～m4 是 a 的好友；t 認識 m1～m3，送了邀請給 a；x 不認識任何人，也送了邀請給 a
-- m3 和 m1、m4 是好友（和 a 有兩位共同好友），m1、m4 各一位，m2 沒有
begin;
select plan(17);

select tests.create_user('a@zhusha.test') as a \gset
select tests.create_user('m1@zhusha.test') as m1 \gset
select tests.create_user('m2@zhusha.test') as m2 \gset
select tests.create_user('m3@zhusha.test') as m3 \gset
select tests.create_user('m4@zhusha.test') as m4 \gset
select tests.create_user('t@zhusha.test') as t \gset
select tests.create_user('x@zhusha.test') as x \gset

insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at)
select least(p, q), greatest(p, q), 'accepted', p, 'invite', now()
from (values
  (:'a'::uuid, :'m1'::uuid), (:'a'::uuid, :'m2'::uuid), (:'a'::uuid, :'m3'::uuid), (:'a'::uuid, :'m4'::uuid),
  (:'t'::uuid, :'m1'::uuid), (:'t'::uuid, :'m2'::uuid), (:'t'::uuid, :'m3'::uuid),
  (:'m3'::uuid, :'m1'::uuid), (:'m3'::uuid, :'m4'::uuid)
) v(p, q);

-- 還沒送邀請：t 在「可能認識的人」
select tests.login_as(:'a');
select results_eq(
  format('select mutual_names, more_mutuals from public.friend_suggestions() where user_id = %L', :'t'),
  $$values (array['m3', 'm1']::text[], true)$$,
  '可能認識的人：和我有最多共同好友的在前'
);

reset role;
insert into public.friendships (user_low_id, user_high_id, status, requested_by, via) values
  (least(:'a'::uuid, :'t'::uuid), greatest(:'a'::uuid, :'t'::uuid), 'pending', :'t', 'suggestion'),
  (least(:'a'::uuid, :'x'::uuid), greatest(:'a'::uuid, :'x'::uuid), 'pending', :'x', 'friend_code');

select tests.login_as(:'a');
select results_eq(
  format('select mutual_names, more_mutuals from public.my_friend_requests() where user_id = %L', :'t'),
  $$values (array['m3', 'm1']::text[], true)$$,
  '好友邀請：最多兩個名字，順序相同，還有更多'
);
select results_eq(
  format('select mutual_names, more_mutuals from public.mutual_friends_preview(%L)', :'t'),
  $$values (array['m3', 'm1']::text[], true)$$,
  '個人小卡：和好友邀請一樣'
);
select results_eq(
  format('select mutual_names, more_mutuals from public.my_friend_requests() where user_id = %L', :'x'),
  $$values ('{}'::text[], false)$$,
  '沒有共同好友：邀請照列，名字是空的'
);
select is((select count(*)::int from public.my_friend_requests()), 2, '有沒有共同好友都只列一次');

-- 停用的、和我有封鎖的、和對方有封鎖的共同好友不列
reset role;
update public.user_profiles set status = 'suspended' where user_id = :'m3';
select tests.login_as(:'a');
select results_eq(
  format('select mutual_names, more_mutuals from public.my_friend_requests() where user_id = %L', :'t'),
  $$values (array['m1', 'm2']::text[], false)$$,
  '停用的共同好友不列'
);

reset role;
insert into public.blocks (user_id, blocked_user_id) values (:'m1', :'a');
select tests.login_as(:'a');
select is((select mutual_names from public.my_friend_requests() where user_id = :'t'), array['m2']::text[], '封鎖我的共同好友不列');

reset role;
insert into public.blocks (user_id, blocked_user_id) values (:'t', :'m2');
select tests.login_as(:'a');
select is((select mutual_names from public.my_friend_requests() where user_id = :'t'), '{}'::text[], '對方封鎖的共同好友不列，邀請還在');

-- 停用的共同好友不算進「至少 2 位」（a 另外加好友，停用之後還是滿 5 位）
reset role;
insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at)
select least(:'a'::uuid, n.id), greatest(:'a'::uuid, n.id), 'accepted', :'a', 'invite', now()
from (select tests.create_user('n' || g || '@zhusha.test') as id from generate_series(1, 3) g) n;
delete from public.blocks;
delete from public.friendships where status = 'pending';
update public.user_profiles set status = 'suspended' where user_id = :'m1';
select tests.login_as(:'a');
select is((select count(*)::int from public.friend_suggestions() where user_id = :'t'), 0, '只剩一位可以列的共同好友：不在可能認識的人');

-- 送出邀請的人看不到我的共同好友以外的事：他沒有收到邀請
select tests.login_as(:'t');
select is((select count(*)::int from public.my_friend_requests()), 0, '送出的人沒有收到的邀請');

reset role;
update public.user_profiles set status = 'active' where user_id = :'m1';
delete from public.blocks;
select tests.login_as(:'a');
select is((select mutual_ids from public.friend_suggestions() where user_id = :'t'), array[:'m1', :'m2']::uuid[], '可能認識的人：小頭像的 ID 和名字的順序相同');

reset role;
insert into public.friendships (user_low_id, user_high_id, status, requested_by, via) values
  (least(:'a'::uuid, :'t'::uuid), greatest(:'a'::uuid, :'t'::uuid), 'pending', :'t', 'suggestion'),
  (least(:'a'::uuid, :'x'::uuid), greatest(:'a'::uuid, :'x'::uuid), 'pending', :'x', 'friend_code');
select tests.login_as(:'a');
select is((select mutual_ids from public.my_friend_requests() where user_id = :'t'), array[:'m1', :'m2']::uuid[], '好友邀請：小頭像的 ID 和名字的順序相同');
select is((select mutual_ids from public.my_friend_requests() where user_id = :'x'), '{}'::uuid[], '沒有共同好友：ID 是空的');

select tests.logout();
select is(has_function_privilege('anon', 'public.friend_suggestions()', 'execute') or has_function_privilege('service_role', 'public.friend_suggestions()', 'execute'), false, '可能認識的人：只有登入的人能呼叫');
select is(has_function_privilege('anon', 'public.my_friend_requests()', 'execute'), false, '沒登入不能呼叫');
select is(has_function_privilege('authenticated', 'private.mutual_friends(uuid, uuid[])', 'execute'), false, 'App 不能直接替別人查共同好友');
select is(has_function_privilege('service_role', 'public.my_friend_requests()', 'execute'), false, '服務權限不能呼叫');

select * from finish();
rollback;
