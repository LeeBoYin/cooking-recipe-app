-- 邀請碼、Google 登入 hook、complete_google_signup（憑 token 認領）、befriend_via_invite、清掉沒認領的帳號
begin;
select plan(66);

select tests.create_user('admin@zhusha.test');
select tests.create_user('someone@zhusha.test');
select tests.create_user('blocked@zhusha.test');
update public.user_profiles set role = 'system_admin'
  where user_id = (select id from auth.users where email = 'admin@zhusha.test');

create temp table u as select
  (select id from auth.users where email = 'admin@zhusha.test') as admin,
  (select id from auth.users where email = 'someone@zhusha.test') as someone,
  (select id from auth.users where email = 'blocked@zhusha.test') as blocked;
grant select on u to public;
-- 管理員發的邀請（服務權限）：受邀的人註冊後和管理員成為好友
create temp table made as select * from public.create_invite(private.uuid_v7(), null, 'free', true, (select admin from u));
grant select on made to public;

create function pg_temp.h(p text) returns text language sql as $$ select encode(extensions.digest(p, 'sha256'), 'hex') $$;
grant execute on function pg_temp.h(text) to public;

---------------------------------------------------------------------------
-- 權限
---------------------------------------------------------------------------
select tests.login_as((select someone from u));
select throws_ok($$select * from public.invite_code_attempts$$, '42501', null, '一般使用者讀不到錯誤紀錄');
select throws_ok($$select public.set_invite_code((select invite_id from made), repeat('a', 64))$$, '42501', null, '一般使用者不能產生邀請碼');
select throws_ok($$select * from public.redeem_invite_code(repeat('a', 64), repeat('b', 64))$$, '42501', null, '一般使用者不能兌換邀請碼');
select tests.logout();
select ok(to_regclass('public.password_reset_links') is null, '重設密碼連結的表已經拿掉');
set local role anon;
select throws_ok($$select public.complete_google_signup('x')$$, '42501', null, '匿名不能完成 Google 註冊');
select throws_ok($$select public.hook_before_user_created('{}'::jsonb)$$, '42501', null, '匿名不能呼叫 hook');
reset role;

---------------------------------------------------------------------------
-- 邀請碼
---------------------------------------------------------------------------
set local role service_role;
select isnt(public.set_invite_code((select invite_id from made), pg_temp.h('K7Q2MX')), null, '產生邀請碼');
reset role;
select ok((select code_expires_at between now() + interval '59 minutes' and now() + interval '61 minutes' from public.invites), '邀請碼 1 小時有效');

-- 重新產生時舊的作廢
set local role service_role;
select public.set_invite_code((select invite_id from made), pg_temp.h('AAAAAA'));
select is((select result from public.redeem_invite_code(repeat('1', 64), pg_temp.h('K7Q2MX'))), 'invalid', '舊的邀請碼作廢');
reset role;

-- 兌換成功：換回新的 token，舊連結作廢，邀請碼用掉
create temp table old_hash as select token_hash h from public.invites;
grant select on old_hash to public;
set local role service_role;
create temp table redeemed as select * from public.redeem_invite_code(repeat('2', 64), pg_temp.h('AAAAAA'));
grant select on redeemed to public;
reset role;
select is((select result from redeemed), 'ok', '新的邀請碼可以兌換');
select is((select invite_id from redeemed), (select invite_id from made), '換回邀請');
select is((select token_hash from public.invites), pg_temp.h((select token from redeemed)), '資料庫只存新 token 的雜湊');
select isnt((select token_hash from public.invites), (select h from old_hash), '舊連結的 token 失效');
select is((select code_hash from public.invites), null, '邀請碼用掉');
set local role service_role;
select is((select result from public.redeem_invite_code(repeat('2', 64), pg_temp.h('AAAAAA'))), 'invalid', '邀請碼只能用一次');
select public.set_invite_code((select invite_id from made), pg_temp.h('CCCCCC'));

-- 錯 5 次暫停：第 5 次回 locked，之後連對的碼也不收
select is((select result from public.redeem_invite_code(repeat('3', 64), repeat('f', 64))), 'invalid', '第 1 次錯');
select is((select result from public.redeem_invite_code(repeat('3', 64), repeat('f', 64))), 'invalid', '第 2 次錯');
select is((select result from public.redeem_invite_code(repeat('3', 64), repeat('f', 64))), 'invalid', '第 3 次錯');
select is((select result from public.redeem_invite_code(repeat('3', 64), repeat('f', 64))), 'invalid', '第 4 次錯');
select is((select result from public.redeem_invite_code(repeat('3', 64), repeat('f', 64))), 'locked', '第 5 次錯開始暫停');
select is((select result from public.redeem_invite_code(repeat('3', 64), pg_temp.h('CCCCCC'))), 'locked', '暫停中連對的碼也不收');
reset role;
select ok((select locked_until between now() + interval '14 minutes' and now() + interval '16 minutes' from public.invite_code_attempts where source_hash = repeat('3', 64)), '暫停 15 分鐘');

-- 暫停到期後可以再試；上一輪失敗超過 15 分鐘就重新計
update public.invite_code_attempts set locked_until = now() - interval '1 minute', last_failed_at = now() - interval '16 minutes' where source_hash = repeat('3', 64);
set local role service_role;
select is((select result from public.redeem_invite_code(repeat('3', 64), repeat('f', 64))), 'invalid', '重新計：又錯 1 次不會馬上暫停');
reset role;
select is((select failed_count from public.invite_code_attempts where source_hash = repeat('3', 64)), 1, '失敗次數從 1 重算');

-- 邀請碼過期、邀請撤銷時一起失效
update public.invites set code_expires_at = now() - interval '1 second';
set local role service_role;
select is((select result from public.redeem_invite_code(repeat('5', 64), pg_temp.h('CCCCCC'))), 'invalid', '邀請碼過期');
select public.set_invite_code((select invite_id from made), pg_temp.h('BBBBBB'));
reset role;
update public.invites set status = 'revoked';
set local role service_role;
select is((select result from public.redeem_invite_code(repeat('5', 64), pg_temp.h('BBBBBB'))), 'invalid', '邀請撤銷後邀請碼失效');
select throws_ok($$select public.set_invite_code((select invite_id from made), repeat('a', 64))$$, 'P0001', 'invite_not_usable', '失效的邀請不能產生邀請碼');
reset role;
update public.invites set status = 'pending';

---------------------------------------------------------------------------
-- Auth「建立使用者前」hook
---------------------------------------------------------------------------
create function pg_temp.ev(p_provider text, p_flag boolean default false) returns jsonb language sql as $$
  select jsonb_build_object('user', jsonb_build_object(
    'email', 'x@zhusha.test',
    'app_metadata', jsonb_build_object('provider', p_provider) || case when p_flag then '{"invite_signup": true}'::jsonb else '{}'::jsonb end));
$$;
grant execute on function pg_temp.ev(text, boolean) to public;

select is(public.hook_before_user_created(pg_temp.ev('google')), '{}'::jsonb, 'Google：一律放行（邀請在登入後認領）');
select is(public.hook_before_user_created(pg_temp.ev('email')) #>> '{error,message}', 'signup_requires_invite', '密碼：公開註冊拒絕');
select is(public.hook_before_user_created(pg_temp.ev('email', true)), '{}'::jsonb, '密碼：後端用 admin API 建立的放行');
select ok(has_function_privilege('supabase_auth_admin', 'public.hook_before_user_created(jsonb)', 'execute'), 'Auth 能執行 hook');
select ok(not has_function_privilege('authenticated', 'public.hook_before_user_created(jsonb)', 'execute'), '一般使用者不能執行 hook');

---------------------------------------------------------------------------
-- complete_google_signup：憑邀請連結的 token 認領
---------------------------------------------------------------------------
create temp table inv as select * from public.create_invite(private.uuid_v7(), null, 'plus', true, (select admin from u));
grant select on inv to public;

insert into auth.users (instance_id, id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values ('00000000-0000-0000-0000-000000000000', '019a9f00-0000-7000-8000-0000000000bb', 'authenticated', 'authenticated',
          'newbie@zhusha.test', now(), '{"provider":"google","providers":["google"]}', '{}', now(), now()),
         ('00000000-0000-0000-0000-000000000000', '019a9f00-0000-7000-8000-0000000000cc', 'authenticated', 'authenticated',
          'late@zhusha.test', now(), '{"provider":"google","providers":["google"]}', '{}', now(), now()),
         ('00000000-0000-0000-0000-000000000000', '019a9f00-0000-7000-8000-0000000000dd', 'authenticated', 'authenticated',
          'unverified@zhusha.test', null, '{"provider":"google","providers":["google"]}', '{}', now(), now());

-- 沒帶對 token：失敗，而且沒有註冊資料
select tests.login_as('019a9f00-0000-7000-8000-0000000000cc');
select throws_ok($$select public.complete_google_signup('not-a-token')$$, 'P0001', 'invite_not_usable', 'token 不對不能註冊');
select throws_ok($$select public.complete_google_signup(null)$$, 'P0001', 'invite_not_usable', '沒有 token 不能註冊');
select is((select count(*)::int from public.user_settings where user_id = '019a9f00-0000-7000-8000-0000000000cc'), 0, '沒有註冊資料');
select throws_ok($$select * from public.my_invites()$$, '42501', null, '沒註冊完的帳號讀寫不到資料');
select tests.logout();
-- email 沒確認：失敗
select tests.login_as('019a9f00-0000-7000-8000-0000000000dd');
select throws_ok(format('select public.complete_google_signup(%L)', (select token from inv)), '42501', 'not_google_user', 'email 沒有確認不能註冊');
select tests.logout();

-- 有邀請：認領、建立資料、和邀請者成為好友、通知邀請者
select tests.login_as('019a9f00-0000-7000-8000-0000000000bb');
select lives_ok(format('select public.complete_google_signup(%L, %L, %L)', (select token from inv), '小美', 'Asia/Tokyo'), '有邀請就能完成註冊');
select tests.logout();
select is((select status from public.invites where id = (select invite_id from inv)), 'accepted', '邀請變成已接受');
select is((select accepted_via from public.invites where id = (select invite_id from inv)), 'google', 'accepted_via 是 google');
select is((select accepted_user_id from public.invites where id = (select invite_id from inv)), '019a9f00-0000-7000-8000-0000000000bb'::uuid, '記下接受的使用者');
select is((select timezone from public.user_settings where user_id = '019a9f00-0000-7000-8000-0000000000bb'), 'Asia/Tokyo', '時區用手機送來的值');
select is((select invite_id from public.user_profiles where user_id = '019a9f00-0000-7000-8000-0000000000bb'), (select invite_id from inv), '帳號記下是哪一筆邀請');
select is((select plan from public.entitlements where user_id = '019a9f00-0000-7000-8000-0000000000bb'), 'plus', '方案跟著邀請走');
select ok(private.is_friend((select admin from u), '019a9f00-0000-7000-8000-0000000000bb'), '和邀請者成為好友');
select is((select via from public.friendships), 'invite', '好友關係來源是邀請');
select is((select array_agg(type) from public.notifications where user_id = (select admin from u)), array['invitee_joined'], '通知邀請者');
select is((select actor_ids from public.notifications where user_id = (select admin from u)), array['019a9f00-0000-7000-8000-0000000000bb'::uuid], '通知記下是誰加入');

-- 重複呼叫不出錯、不改暱稱、連結不能給第二個人
select tests.login_as('019a9f00-0000-7000-8000-0000000000bb');
select lives_ok(format('select public.complete_google_signup(%L, %L)', (select token from inv), '另一個名字'), '重複呼叫不出錯');
select tests.logout();
select is((select display_name from public.user_identities where user_id = '019a9f00-0000-7000-8000-0000000000bb'), '小美', '重複呼叫不改暱稱');
select tests.login_as('019a9f00-0000-7000-8000-0000000000cc');
select throws_ok(format('select public.complete_google_signup(%L)', (select token from inv)), 'P0001', 'invite_not_usable', '用掉的連結不能給第二個人');
select tests.logout();

-- 好友旗標為假時不建立好友關係
create temp table inv2 as select * from public.create_invite(private.uuid_v7(), null, 'free', false, (select admin from u));
grant select on inv2 to public;
select tests.login_as('019a9f00-0000-7000-8000-0000000000cc');
select lives_ok(format('select public.complete_google_signup(%L)', (select token from inv2)), '旗標為假也能註冊');
select tests.logout();
select ok(not private.is_friend((select admin from u), '019a9f00-0000-7000-8000-0000000000cc'), '旗標為假就不成為好友');

---------------------------------------------------------------------------
-- befriend_via_invite：已經有帳號的人打開邀請連結
---------------------------------------------------------------------------
create temp table inv3 as select * from public.create_invite(private.uuid_v7(), null, 'free', true, (select admin from u));
grant select on inv3 to public;
select tests.login_as((select someone from u));
select is(public.befriend_via_invite((select token from inv3)), 'befriended', '已有帳號的人直接成為好友');
select is(public.befriend_via_invite((select token from inv3)), 'noop', '已經是好友什麼都不做');
select is(public.befriend_via_invite('no-such-token'), 'invalid', '連結無效');
select tests.logout();
select is((select status from public.invites where id = (select invite_id from inv3)), 'pending', '連結不會用掉');
select is((select count(*)::int from public.notifications where user_id = (select admin from u) and type = 'invitee_joined'), 2, '邀請者收到兩則通知（新註冊的一位、已有帳號的一位；旗標為假的那位沒有）');
-- 封鎖時什麼都不做
insert into public.blocks (user_id, blocked_user_id) values ((select admin from u), (select blocked from u));
select tests.login_as((select blocked from u));
select is(public.befriend_via_invite((select token from inv3)), 'noop', '有封鎖時什麼都不做');
select tests.logout();
select ok(not private.is_friend((select admin from u), (select blocked from u)), '封鎖時沒有成為好友');
-- 自己的連結
select tests.login_as((select admin from u));
select is(public.befriend_via_invite((select token from inv3)), 'noop', '自己的連結什麼都不做');
select tests.logout();
-- 過期的連結
update public.invites set expires_at = now() - interval '1 second' where id = (select invite_id from inv3);
select tests.login_as((select blocked from u));
select is(public.befriend_via_invite((select token from inv3)), 'invalid', '過期的連結無效');
select tests.logout();

---------------------------------------------------------------------------
-- 每日維護：刪掉沒認領到邀請的 Google 帳號
---------------------------------------------------------------------------
insert into auth.users (instance_id, id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values ('00000000-0000-0000-0000-000000000000', '019a9f00-0000-7000-8000-0000000000e1', 'authenticated', 'authenticated',
          'old-unclaimed@zhusha.test', now(), '{"provider":"google","providers":["google"]}', '{}', now() - interval '25 hours', now()),
         ('00000000-0000-0000-0000-000000000000', '019a9f00-0000-7000-8000-0000000000e2', 'authenticated', 'authenticated',
          'old-password@zhusha.test', now(), '{"provider":"email","providers":["email"]}', '{}', now() - interval '25 hours', now());
select private.purge_unclaimed_accounts();
select is((select count(*)::int from auth.users where email = 'old-unclaimed@zhusha.test'), 0, '超過 24 小時沒認領的 Google 帳號刪掉');
select is((select count(*)::int from auth.users where email = 'unverified@zhusha.test'), 1, '還沒超過 24 小時的留著');
select is((select count(*)::int from auth.users where email = 'old-password@zhusha.test'), 1, '密碼帳號不動');
select is((select count(*)::int from auth.users where email = 'newbie@zhusha.test'), 1, '有註冊資料的不動');

select * from finish();
rollback;
