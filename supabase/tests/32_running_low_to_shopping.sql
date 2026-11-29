-- 快用完了順便加到購物清單（個人的選項）：預設值與權限（16 第三、四節）
begin;
select plan(11);

select tests.create_user('alice@zhusha.test') as alice \gset
select tests.create_user('bob@zhusha.test') as bob \gset
select tests.kitchen_of(:'alice') as alice_kitchen \gset
-- 同一個廚房的家人，也看不到、改不到彼此的設定
insert into public.kitchen_members (id, kitchen_id, user_id, role)
  values (private.uuid_v7(), :'alice_kitchen', :'bob', 'member');

-- 模擬雲端：服務權限對資料表沒有預設的讀寫權限
revoke all on all tables in schema public from service_role;

select is((select running_low_to_shopping from public.user_settings where user_id = :'alice'), false, '預設關閉');
select col_not_null('public', 'user_settings', 'running_low_to_shopping', '不能是空的');

select tests.login_as(:'alice');
select lives_ok(format('update public.user_settings set running_low_to_shopping = true where user_id = %L', :'alice'), '可以打開自己的');
select is((select running_low_to_shopping from public.user_settings where user_id = :'alice'), true, '打開後讀得到');
select throws_ok(format('update public.user_settings set running_low_to_shopping = null where user_id = %L', :'alice'), '23502', null, '不能清成空的');
select is((select count(*)::int from public.user_settings where user_id = :'bob'), 0, '看不到家人的設定');
update public.user_settings set running_low_to_shopping = true where user_id = :'bob';
select lives_ok(format('update public.user_settings set running_low_to_shopping = false where user_id = %L', :'alice'), '可以關掉自己的');
select is((select running_low_to_shopping from public.user_settings where user_id = :'alice'), false, '關掉後讀得到');
select tests.logout();
select is((select running_low_to_shopping from public.user_settings where user_id = :'bob'), false, '改不到家人的設定');

-- 停用的帳號不能改
update public.user_profiles set status = 'suspended' where user_id = :'alice';
select tests.login_as(:'alice');
select throws_ok(format('update public.user_settings set running_low_to_shopping = true where user_id = %L', :'alice'), '42501', null, '停用的帳號不能改');
select tests.logout();

set local role anon;
select throws_ok('update public.user_settings set running_low_to_shopping = true', '42501', null, '沒登入不能改');
reset role;

select * from finish();
rollback;
