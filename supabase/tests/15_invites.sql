-- 邀請：資料表權限、create_invite（使用者與服務權限兩條路、名額、人數上限）、revoke_invite、my_invites
begin;
select plan(37);

select tests.create_user('admin@zhusha.test');
select tests.create_user('someone@zhusha.test');
select tests.create_user('other@zhusha.test');
update public.user_profiles set role = 'system_admin'
  where user_id = (select id from auth.users where email = 'admin@zhusha.test');
create temp table u as select
  (select id from auth.users where email = 'admin@zhusha.test') as admin,
  (select id from auth.users where email = 'someone@zhusha.test') as someone,
  (select id from auth.users where email = 'other@zhusha.test') as other;
grant select on u to public;

-- 邀請表本身誰都不能讀寫
select tests.login_as((select someone from u));
select throws_ok($$select * from public.invites$$, '42501', null, '一般使用者不能讀邀請表');
select throws_ok($$insert into public.invites (id, token) values (private.uuid_v7(), repeat('a', 43))$$, '42501', null, '一般使用者不能寫邀請表');
select tests.logout();
set local role anon;
select throws_ok($$select * from public.create_invite(private.uuid_v7())$$, '42501', null, '匿名不能發邀請');
select throws_ok($$select public.my_invites()$$, '42501', null, '匿名不能看邀請名額');
select throws_ok($$select public.revoke_invite(private.uuid_v7())$$, '42501', null, '匿名不能撤銷邀請');
select throws_ok($$select public.befriend_via_invite('x')$$, '42501', null, '匿名不能用邀請連結加好友');
reset role;

-- 使用者可以發：占名額、備註與方案用預設值、14 天、存 token 本身
update public.app_config set invite_quota = 2;
select tests.login_as((select someone from u));
create temp table made as
  select * from public.create_invite(private.uuid_v7(), '偷偷寫備註', 'plus', false);
grant select on made to public;
select is((select (public.my_invites() ->> 'remaining')::int), 1, '發一個，還剩 1 個名額');
select tests.logout();

select is((select note from public.invites), null, '使用者發的邀請不能有備註');
select is((select plan from public.invites), 'free', '使用者發的邀請固定 free');
select is((select befriend_inviter from public.invites), true, '使用者發的邀請固定和邀請者成為好友');
select is((select counts_toward_quota from public.invites), true, '使用者發的占名額');
select is((select invited_by from public.invites), (select someone from u), '邀請者是發的人');
select is((select token from public.invites), (select token from made), '存 token 本身（發的人隨時能再拿出來傳）');
select ok((select expires_at between now() + interval '13 days 23 hours' and now() + interval '14 days 1 hour' from public.invites), '14 天有效');

-- 名額用完
select tests.login_as((select someone from u));
select lives_ok($$select * from public.create_invite(private.uuid_v7())$$, '第二個還有名額');
select throws_ok($$select * from public.create_invite(private.uuid_v7())$$, 'P0001', 'invite_quota_used', '名額用完不能再發');
select is((select (public.my_invites() ->> 'remaining')::int), 0, '剩 0 個');
select is((select jsonb_array_length(public.my_invites() -> 'invites')), 2, '列出兩個還沒用的連結');
select is((public.my_invites() -> 'invites' -> 0 ->> 'token'), (select token from made), '清單給發的人 token（依建立時間，第一個是最早的）');

-- 撤銷：名額還回來；不能撤銷別人的、不能重複撤銷
select lives_ok($$select public.revoke_invite((select invite_id from made))$$, '撤銷自己的邀請');
select is((select (public.my_invites() ->> 'remaining')::int), 1, '撤銷後名額還回來');
select throws_ok($$select public.revoke_invite((select invite_id from made))$$, 'P0001', 'invite_not_usable', '不能重複撤銷');
select tests.logout();
select is((select token from public.invites where id = (select invite_id from made)), null, '撤銷後清掉 token');
create temp table second as select id from public.invites where id <> (select invite_id from made);
grant select on second to public;
select tests.login_as((select other from u));
select throws_ok($$select public.revoke_invite((select id from second))$$, 'P0001', 'invite_not_usable', '不能撤銷別人的邀請');
select tests.logout();

-- 過期的待接受邀請不占名額；已接受的占名額
update public.invites set expires_at = now() - interval '1 minute' where status = 'pending';
select tests.login_as((select someone from u));
select is((select (public.my_invites() ->> 'remaining')::int), 2, '過期的不占名額');
select tests.logout();
update public.invites set status = 'accepted', token = null, accepted_at = now(), accepted_user_id = (select other from u) where status = 'pending';
select tests.login_as((select someone from u));
select is((select (public.my_invites() ->> 'remaining')::int), 1, '已接受的占名額（兩個名額，一個已撤銷、一個已接受）');
select tests.logout();

-- 停用的帳號不能發
update public.user_profiles set status = 'suspended' where user_id = (select other from u);
select tests.login_as((select other from u));
select throws_ok($$select * from public.create_invite(private.uuid_v7())$$, '42501', null, '停用的帳號不能發邀請');
select throws_ok($$select public.my_invites()$$, '42501', null, '停用的帳號不能看邀請名額');
select tests.logout();
update public.user_profiles set status = 'active' where user_id = (select other from u);

-- 服務權限：不占名額、可以寫備註與方案、邀請者可指定或留空
create temp table made2 as
  select * from public.create_invite(private.uuid_v7(), '  小美，大學同學 ', 'plus', false, (select admin from u));
grant select on made2 to public;
select is((select note from public.invites where id = (select invite_id from made2)), '小美，大學同學', '備註去掉空白');
select is((select plan from public.invites where id = (select invite_id from made2)), 'plus', '服務權限可以選方案');
select is((select counts_toward_quota from public.invites where id = (select invite_id from made2)), false, '服務權限發的不占名額');
select is((select befriend_inviter from public.invites where id = (select invite_id from made2)), false, '可以取消好友旗標');
select throws_ok($$select * from public.create_invite(private.uuid_v7(), null, 'vip')$$, '22023', 'invalid_invite_input', '方案不合法');
select lives_ok($$select * from public.create_invite(private.uuid_v7(), null, 'free', true, null)$$, '邀請者可以留空（本機用）');

-- 人數上限：已註冊的人加上還沒過期的待接受邀請
update public.app_config set max_users = (select count(*) from public.user_profiles) + (select count(*) from public.invites where status = 'pending' and expires_at > now());
select throws_ok($$select * from public.create_invite(private.uuid_v7())$$, '53400', 'invite_capacity', '額滿時不能再邀請');
update public.app_config set max_users = max_users + 1, invite_quota = 5;
select lives_ok($$select * from public.create_invite(private.uuid_v7())$$, '放寬上限後可以邀請');

-- 全站額滿時 my_invites 會告訴畫面
update public.app_config set max_users = (select count(*) from public.user_profiles) + (select count(*) from public.invites where status = 'pending' and expires_at > now());
select tests.login_as((select someone from u));
select is((public.my_invites() ->> 'site_full')::boolean, true, '全站額滿');
select tests.logout();

select * from finish();
rollback;
