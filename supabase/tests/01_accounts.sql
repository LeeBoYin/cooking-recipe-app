-- 帳號的權限測試（16 第三、四、八節）
begin;
select plan(20);

select tests.create_user('alice@zhusha.test') as alice \gset
select tests.create_user('bob@zhusha.test') as bob \gset

---------------------------------------------------------------------------
-- 註冊時建立的資料
---------------------------------------------------------------------------
select is((select count(*)::int from public.user_profiles where user_id = :'alice' and status = 'active'), 1, '註冊後帳號是啟用中');
select is((select display_name from public.user_identities where user_id = :'alice'), 'alice', '註冊後有暱稱');
select is((select timezone from public.user_settings where user_id = :'alice'), 'Asia/Taipei', '沒給時區就用台灣');
select is((select count(*)::int from public.entitlements where user_id = :'alice'), 1, '註冊後有方案');
select is((select count(*)::int from public.analytics_identities where user_id = :'alice'), 1, '註冊後有分析 ID');
select lives_ok(format('select public.setup_new_user(%L, %L, %L)', :'alice', '改名', 'Asia/Tokyo'), '重複呼叫不出錯');
select is((select display_name || ' ' || timezone from public.user_identities i join public.user_settings s using (user_id) where user_id = :'alice'),
  'alice Asia/Taipei', '重複呼叫不覆蓋原本的資料');

---------------------------------------------------------------------------
-- 只看得到自己的
---------------------------------------------------------------------------
select tests.login_as(:'alice');
select is((select count(*)::int from public.user_settings), 1, '只看得到自己的設定');
select is((select count(*)::int from public.user_identities), 1, '只看得到自己的暱稱（好友的規則在 2-01 加）');
select throws_ok('select * from public.user_profiles', '42501', null, '帳號狀態不開放給 App');

---------------------------------------------------------------------------
-- 能改的、不能改的
---------------------------------------------------------------------------
update public.user_identities set display_name = '愛麗絲' where user_id = :'alice';
update public.user_identities set display_name = '被改了' where user_id = :'bob';
update public.user_settings set timezone = 'America/Los_Angeles', analytics_opt_out = true where user_id = :'alice';
update public.user_settings set timezone = 'Asia/Tokyo' where user_id = :'bob';

select is((select display_name from public.user_identities where user_id = :'alice'), '愛麗絲', '可以改自己的暱稱');
select is((select timezone from public.user_settings where user_id = :'alice'), 'America/Los_Angeles', '可以改自己的時區');
select throws_ok($$update public.user_settings set timezone = 'Mars/Olympus'$$, '22023', null, '時區要是有效的 IANA 時區');
select throws_ok(format('update public.user_settings set user_id = %L', :'bob'), '42501', null, '不能改設定屬於誰');
select throws_ok(format('select public.setup_new_user(%L)', :'bob'), '42501', null, 'App 不能呼叫註冊流程');
select tests.logout();
select is((select display_name from public.user_identities where user_id = :'bob'), 'bob', '改不到別人的暱稱');
select is((select timezone from public.user_settings where user_id = :'bob'), 'Asia/Taipei', '改不到別人的設定');

set local role anon;
select throws_ok('select * from public.user_settings', '42501', null, '匿名不能讀設定');
select throws_ok('select * from public.user_identities', '42501', null, '匿名不能讀暱稱');
reset role;

---------------------------------------------------------------------------
-- 停用的帳號不能寫入
---------------------------------------------------------------------------
update public.user_profiles set status = 'suspended' where user_id = :'alice';
select tests.login_as(:'alice');
select throws_ok(format('update public.user_identities set display_name = %L where user_id = %L', '停用後', :'alice'), '42501', null, '停用的帳號不能改資料');
select tests.logout();

select * from finish();
rollback;
