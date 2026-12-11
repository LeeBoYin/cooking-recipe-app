-- 2-39 個人小卡的共同好友：mutual_friends_preview
-- a 是看的人；m1～m4 是 a 的好友；t 和 m1、m2 是好友（朋友的朋友）；x 不認識任何人
begin;
select plan(14);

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
  (:'t'::uuid, :'m1'::uuid), (:'t'::uuid, :'m2'::uuid)
) v(p, q);

select tests.login_as(:'a');
select results_eq(
  format('select mutual_names, more_mutuals from public.mutual_friends_preview(%L)', :'t'),
  $$values (array['m1', 'm2']::text[], false)$$,
  '兩位共同好友'
);

reset role;
insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at)
values (least(:'t'::uuid, :'m3'::uuid), greatest(:'t'::uuid, :'m3'::uuid), 'accepted', :'t', 'invite', now());
select tests.login_as(:'a');
select results_eq(
  format('select mutual_names, more_mutuals from public.mutual_friends_preview(%L)', :'t'),
  $$values (array['m1', 'm2']::text[], true)$$,
  '超過兩位：只給兩個名字，加上還有更多'
);

-- 停用的、和我有封鎖的、和對方有封鎖的共同好友不列
reset role;
update public.user_profiles set status = 'suspended' where user_id = :'m1';
select tests.login_as(:'a');
select results_eq(
  format('select mutual_names, more_mutuals from public.mutual_friends_preview(%L)', :'t'),
  $$values (array['m2', 'm3']::text[], false)$$,
  '停用的共同好友不列'
);

reset role;
insert into public.blocks (user_id, blocked_user_id) values (:'a', :'m2');
select tests.login_as(:'a');
select is((select mutual_names from public.mutual_friends_preview(:'t')), array['m3']::text[], '我封鎖的共同好友不列');

reset role;
insert into public.blocks (user_id, blocked_user_id) values (:'m3', :'t');
select tests.login_as(:'a');
select is((select count(*)::int from public.mutual_friends_preview(:'t')), 0, '沒有可以列的共同好友：零列');

reset role;
delete from public.blocks;
update public.user_profiles set status = 'active' where user_id = :'m1';

select tests.login_as(:'a');
select is((select count(*)::int from public.mutual_friends_preview(:'m1')), 0, '已經是好友');
select is((select count(*)::int from public.mutual_friends_preview(:'a')), 0, '自己');
select is((select count(*)::int from public.mutual_friends_preview(:'x')), 0, '沒有共同好友的人');

reset role;
insert into public.blocks (user_id, blocked_user_id) values (:'t', :'a');
select tests.login_as(:'a');
select is((select count(*)::int from public.mutual_friends_preview(:'t')), 0, '對方封鎖我');

reset role;
delete from public.blocks;
insert into public.blocks (user_id, blocked_user_id) values (:'a', :'t');
select tests.login_as(:'a');
select is((select count(*)::int from public.mutual_friends_preview(:'t')), 0, '我封鎖對方');

reset role;
delete from public.blocks;
update public.user_profiles set status = 'suspended' where user_id = :'t';
select tests.login_as(:'a');
select is((select count(*)::int from public.mutual_friends_preview(:'t')), 0, '對方帳號停用');

select tests.logout();
select is(has_function_privilege('anon', 'public.mutual_friends_preview(uuid)', 'execute'), false, '沒登入不能呼叫');
-- 模擬雲端：service_role 沒有任何資料表的預設權限，這個函式也不給它
revoke all on all tables in schema public from service_role;
select is(has_function_privilege('service_role', 'public.mutual_friends_preview(uuid)', 'execute'), false, '服務權限不能呼叫');

select tests.login_as(:'t');
select throws_ok(format('select * from public.mutual_friends_preview(%L)', :'a'), '42501', null, '停用的帳號不能呼叫');

select * from finish();
rollback;
