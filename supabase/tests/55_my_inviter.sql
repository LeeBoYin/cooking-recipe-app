-- 2-08 my_inviter：被誰邀請（新手引導 ④）。A 是邀請者，B 被 A 邀請且是好友，C 被 A 邀請但已封鎖，D 沒有邀請者。
begin;
select plan(6);

select tests.create_user('a@zhusha.test') as a \gset
select tests.create_user('b@zhusha.test') as b \gset
select tests.create_user('c@zhusha.test') as c \gset
select tests.create_user('d@zhusha.test') as d \gset

select private.uuid_v7() as i1 \gset
select private.uuid_v7() as i2 \gset
insert into public.invites (id, token_hash, invited_by, status, accepted_at, accepted_user_id) values
  (:'i1', repeat('a', 64), :'a', 'accepted', now(), :'b'),
  (:'i2', repeat('b', 64), :'a', 'accepted', now(), :'c');
update public.user_profiles set invite_id = :'i1' where user_id = :'b';
update public.user_profiles set invite_id = :'i2' where user_id = :'c';

insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at) values
  (least(:'a'::uuid, :'b'::uuid), greatest(:'a'::uuid, :'b'::uuid), 'accepted', :'a', 'invite', now()),
  (least(:'a'::uuid, :'c'::uuid), greatest(:'a'::uuid, :'c'::uuid), 'accepted', :'a', 'invite', now());

select tests.login_as(:'b');
select is((select user_id from public.my_inviter()), :'a'::uuid, '好友的邀請者：回邀請者');
select is((select count(*)::int from public.my_inviter()), 1, '只回一列');

select tests.login_as(:'d');
select is((select count(*)::int from public.my_inviter()), 0, '沒有邀請者：沒有列');

select tests.login_as(:'a');
select is((select count(*)::int from public.my_inviter()), 0, '邀請者自己：沒有列');

select tests.login_as(:'c');
select public.block_user(:'a');
select is((select count(*)::int from public.my_inviter()), 0, '封鎖了邀請者：沒有列');

select tests.logout();
set local role anon;
select throws_ok($$select * from public.my_inviter()$$, '42501', null, '匿名不能呼叫');

select * from finish();
rollback;
