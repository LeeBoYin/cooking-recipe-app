-- 家人的資料表：成員的看過時間與權限、加入代碼、通知、待送通知、通知開關（M2-01；16 第三、四節）
begin;
select plan(78);

-- 執行一句 UPDATE／DELETE，回傳影響幾列（用呼叫者的權限執行，RLS 照常生效）
create function tests.affected_rows(p_sql text)
returns integer
language plpgsql
as $$
declare
  v_count integer;
begin
  execute p_sql;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
grant execute on function tests.affected_rows(text) to authenticated;

select tests.create_user('owner@zhusha.test') as owner \gset
select tests.create_user('member@zhusha.test', false) as member \gset
select tests.create_user('stranger@zhusha.test') as stranger \gset
select tests.create_user('exmember@zhusha.test', false) as exmember \gset
select tests.kitchen_of(:'owner') as k1 \gset
select tests.kitchen_of(:'stranger') as k2 \gset
insert into public.kitchen_members (id, kitchen_id, user_id, role)
  values (private.uuid_v7(), :'k1', :'member', 'member');
insert into public.kitchen_members (id, kitchen_id, user_id, role, left_at)
  values (private.uuid_v7(), :'k1', :'exmember', 'member', now());

-- 模擬雲端：服務權限對資料表沒有預設的讀寫權限
revoke all on all tables in schema public from service_role;

---------------------------------------------------------------------------
-- 一、成員：看過時間與欄位權限
---------------------------------------------------------------------------
select col_type_is('public', 'kitchen_members', 'shopping_seen_at', 'timestamp with time zone', '有購物清單的看過時間');
select col_type_is('public', 'kitchen_members', 'pantry_seen_at', 'timestamp with time zone', '有食材頁的看過時間');
select col_is_null('public', 'kitchen_members', 'shopping_seen_at', '購物清單的看過時間可以是空的');
select col_is_null('public', 'kitchen_members', 'pantry_seen_at', '食材頁的看過時間可以是空的');
update public.kitchen_members set shopping_seen_at = now() where user_id = :'owner';

select tests.login_as(:'member');
select is((select count(*)::int from public.kitchen_members where kitchen_id = :'k1'), 3, '成員讀得到成員名單（含前成員的紀錄）');
select is((select count(*)::int from public.kitchen_members where kitchen_id = :'k1' and shopping_seen_at is not null), 1, '同廚房的人讀得到看過時間');
select throws_ok(format('update public.kitchen_members set shopping_seen_at = now() where user_id = %L', :'member'), '42501', null, '本人不能直接寫購物清單的看過時間');
select throws_ok(format('update public.kitchen_members set pantry_seen_at = now() where user_id = %L', :'member'), '42501', null, '本人不能直接寫食材頁的看過時間');
select is(tests.affected_rows(format('update public.kitchen_members set share_dietary_info = false, expiry_alerts = false, default_diners_all = true where user_id = %L', :'member')), 1, '本人可以改自己的提醒與分享設定');
select is(tests.affected_rows(format('update public.kitchen_members set expiry_alerts = false where user_id = %L', :'owner')), 0, '改不到家人的設定');
select throws_ok(format($$update public.kitchen_members set role = 'admin' where user_id = %L$$, :'member'), '42501', null, '不能直接把自己改成管理者');
select throws_ok(format('update public.kitchen_members set left_at = now() where user_id = %L', :'member'), '42501', null, '不能直接改離開時間');
select throws_ok(format('delete from public.kitchen_members where user_id = %L', :'member'), '42501', null, '不能直接刪成員紀錄');

select tests.login_as(:'owner');
select throws_ok(format($$update public.kitchen_members set role = 'admin' where user_id = %L$$, :'member'), '42501', null, '管理者改角色只經資料庫函式，不能直接寫');

select tests.login_as(:'stranger');
select is((select count(*)::int from public.kitchen_members where kitchen_id = :'k1'), 0, '別的廚房的人讀不到成員名單');
select tests.login_as(:'exmember');
select is((select count(*)::int from public.kitchen_members where kitchen_id = :'k1'), 0, '離開的人讀不到成員名單');
select is(tests.affected_rows(format('update public.kitchen_members set expiry_alerts = false where user_id = %L', :'exmember')), 0, '離開的人改不了舊的成員紀錄');
select tests.logout();

---------------------------------------------------------------------------
-- 二、加入代碼：沒有任何 API 角色能直接存取
---------------------------------------------------------------------------
select is((select relrowsecurity from pg_class where oid = 'public.kitchen_join_codes'::regclass), true, '代碼表開著 RLS');
select is((select count(*)::int from pg_policies where tablename = 'kitchen_join_codes'), 0, '代碼表沒有任何政策');
select lives_ok(format($$insert into public.kitchen_join_codes (id, kitchen_id, created_by, code_hash) values (private.uuid_v7(), %L, %L, repeat('a', 64))$$, :'k1', :'owner'), '資料庫函式的擁有者可以寫');
select is((select expires_at - created_at from public.kitchen_join_codes), interval '10 minutes', '預設 10 分鐘後到期');
select throws_ok(format($$insert into public.kitchen_join_codes (id, kitchen_id, code_hash) values (private.uuid_v7(), %L, '123456')$$, :'k1'), '23514', null, '不能存原始代碼');
select throws_ok(format($$update public.kitchen_join_codes set used_by = %L$$, :'member'), '23514', null, '有用掉的人就要有用掉的時間');

select tests.login_as(:'owner');
select throws_ok('select * from public.kitchen_join_codes', '42501', null, '產生代碼的人也不能直接讀');
select throws_ok(format($$insert into public.kitchen_join_codes (id, kitchen_id, code_hash) values (private.uuid_v7(), %L, repeat('b', 64))$$, :'k1'), '42501', null, '不能直接新增代碼');
select throws_ok('update public.kitchen_join_codes set used_at = now()', '42501', null, '不能直接改代碼');
select throws_ok('delete from public.kitchen_join_codes', '42501', null, '不能直接刪代碼');
select tests.logout();
set local role anon;
select throws_ok('select * from public.kitchen_join_codes', '42501', null, '沒登入讀不到代碼');
set local role service_role;
select throws_ok('select * from public.kitchen_join_codes', '42501', null, '服務權限也不能直接讀代碼');
reset role;

---------------------------------------------------------------------------
-- 三、通知
---------------------------------------------------------------------------
select private.uuid_v7() as n_owner \gset
select private.uuid_v7() as n_member \gset
select private.uuid_v7() as n_ex \gset

select lives_ok(format($$insert into public.notifications (id, user_id, type, actor_id, data) values (%L, %L, 'kitchen_shopping_changed', %L,
  jsonb_build_object('schemaVersion', 1, 'kitchenId', %L::text, 'added', 3, 'updated', 0, 'removed', 0, 'names', jsonb_build_array('醬油', '蔥', '蛋')))$$,
  :'n_owner', :'owner', :'member', :'k1'), '合併型通知帶 data');
insert into public.notifications (id, user_id, type, actor_id, target_type, target_id)
  values (:'n_member', :'member', 'kitchen_member_joined', :'owner', 'kitchen', :'k1'),
         (:'n_ex', :'exmember', 'kitchen_role_changed', :'owner', null, null);
select lives_ok(format($$insert into public.notifications (id, user_id, type)
  select private.uuid_v7(), %L, t from unnest(array[
    'friend_request', 'friend_accepted', 'friend_share', 'reaction', 'comment', 'comment_reply', 'recipe_bookmarked', 'cooked_your_recipe',
    'kitchen_invite', 'kitchen_member_joined', 'kitchen_member_left', 'kitchen_role_changed', 'kitchen_shopping_changed', 'kitchen_shopping_stocked'
  ]) t$$, :'stranger'), '所有通知類型都能寫');
select throws_ok(format($$insert into public.notifications (id, user_id, type) values (private.uuid_v7(), %L, 'nope')$$, :'owner'), '23514', null, '不認得的類型不收');
select throws_ok(format($$insert into public.notifications (id, user_id, type, target_type) values (private.uuid_v7(), %L, 'comment', 'recipe')$$, :'owner'), '23514', null, '目標的種類和 ID 要一起給');
select throws_ok(format($$insert into public.notifications (id, user_id, type, data) values (private.uuid_v7(), %L, 'kitchen_shopping_changed', '{"schemaVersion": 1}')$$, :'owner'), '23514', null, 'data 缺欄位不收');
select throws_ok(format($$insert into public.notifications (id, user_id, type, data) values (private.uuid_v7(), %L, 'kitchen_shopping_stocked',
  jsonb_build_object('schemaVersion', 1, 'kitchenId', %L::text, 'added', 4, 'updated', 0, 'removed', 0, 'names', jsonb_build_array('a', 'b', 'c', 'd')))$$, :'owner', :'k1'), '23514', null, 'data 的名稱最多 3 樣');
select throws_ok(format($$insert into public.notifications (id, user_id, type, data) values (private.uuid_v7(), %L, 'comment',
  jsonb_build_object('schemaVersion', 1, 'kitchenId', %L::text, 'added', 1, 'updated', 0, 'removed', 0, 'names', '[]'::jsonb))$$, :'owner', :'k1'), '23514', null, '不是合併型的通知不能帶 data');

select tests.login_as(:'owner');
select results_eq('select id from public.notifications', format('values (%L::uuid)', :'n_owner'), '本人只讀得到自己的通知（家人的看不到）');
select throws_ok(format($$insert into public.notifications (id, user_id, type) values (private.uuid_v7(), %L, 'comment')$$, :'owner'), '42501', null, '不能自己新增通知');
select throws_ok(format($$insert into public.notifications (id, user_id, type) values (private.uuid_v7(), %L, 'comment')$$, :'member'), '42501', null, '不能幫家人新增通知');
select is(tests.affected_rows(format('update public.notifications set read_at = now() where id = %L', :'n_owner')), 1, '本人可以標已讀');
select throws_ok(format($$update public.notifications set type = 'comment' where id = %L$$, :'n_owner'), '42501', null, '不能改類型');
select throws_ok(format('update public.notifications set data = null where id = %L', :'n_owner'), '42501', null, '不能改內容');
select throws_ok(format('update public.notifications set user_id = %L where id = %L', :'member', :'n_owner'), '42501', null, '不能改收件人');
select is(tests.affected_rows(format('update public.notifications set read_at = now() where id = %L', :'n_member')), 0, '改不到家人的通知');
select is(tests.affected_rows(format('delete from public.notifications where id = %L', :'n_member')), 0, '刪不到家人的通知');

select tests.login_as(:'stranger');
select is((select count(*)::int from public.notifications where id in (:'n_owner', :'n_member', :'n_ex')), 0, '別的廚房的人讀不到');
select is(tests.affected_rows(format('delete from public.notifications where id = %L', :'n_owner')), 0, '別的廚房的人刪不到');

-- 通知屬於個人：離開廚房後，自己的通知還是讀得到、刪得掉
select tests.login_as(:'exmember');
select is((select count(*)::int from public.notifications), 1, '離開的成員讀得到自己的通知');
select is(tests.affected_rows(format('delete from public.notifications where id = %L', :'n_ex')), 1, '離開的成員刪得掉自己的通知');
select tests.logout();

-- 停用的帳號不能寫
update public.user_profiles set status = 'suspended' where user_id = :'member';
select tests.login_as(:'member');
select throws_ok(format('update public.notifications set read_at = now() where id = %L', :'n_member'), '42501', null, '停用的帳號不能標已讀');
select is(tests.affected_rows(format('delete from public.notifications where id = %L', :'n_member')), 0, '停用的帳號不能刪通知');
select throws_ok(format('update public.kitchen_members set expiry_alerts = true where user_id = %L', :'member'), '42501', null, '停用的帳號不能改成員設定');
select throws_ok(format($$update public.user_settings set social_notify = '{"schemaVersion": 1}' where user_id = %L$$, :'member'), '42501', null, '停用的帳號不能改通知開關');
select tests.logout();
update public.user_profiles set status = 'active' where user_id = :'member';

set local role anon;
select throws_ok('select * from public.notifications', '42501', null, '沒登入讀不到通知');
select throws_ok('delete from public.notifications', '42501', null, '沒登入不能刪通知');
set local role service_role;
select throws_ok('select * from public.notifications', '42501', null, '服務權限沒有直接讀通知的授權');
reset role;

-- 本人可以刪自己的
select tests.login_as(:'owner');
select is(tests.affected_rows(format('delete from public.notifications where id = %L', :'n_owner')), 1, '本人可以刪自己的通知');
select tests.logout();

-- 做這件事的人刪了帳號，通知留著、actor 變空
update public.notifications set actor_id = :'exmember' where id = :'n_member';
delete from auth.users where id = :'exmember';
select is((select actor_id from public.notifications where id = :'n_member'), null::uuid, '刪帳號後 actor 變空');

---------------------------------------------------------------------------
-- 四、待送的合併通知：只在後端
---------------------------------------------------------------------------
select lives_ok(format($$insert into public.notification_digests (user_id, kitchen_id, actor_id, type, items) values (%L, %L, %L, 'kitchen_shopping_changed',
  '{"schemaVersion": 1, "items": [{"name": "蔥", "op": "add", "at": "2026-11-30T10:00:00+00:00"}], "overflow": {"add": 1, "update": 0, "remove": 0, "stock": 0, "lastAt": "2026-11-30T10:01:00+00:00"}}')$$,
  :'owner', :'k1', :'member'), '資料庫函式的擁有者可以寫待送');
select is((select deliver_at - created_at from public.notification_digests), interval '10 minutes', '預設 10 分鐘後送出');
select throws_ok(format($$insert into public.notification_digests (user_id, kitchen_id, actor_id, type, items) values (%L, %L, %L, 'kitchen_shopping_changed', '{"schemaVersion": 1, "items": []}')$$,
  :'owner', :'k1', :'member'), '23505', null, '同一組還沒送出的只有一筆');
select lives_ok(format($$insert into public.notification_digests (user_id, kitchen_id, actor_id, type, items) values (%L, %L, %L, 'kitchen_shopping_stocked', '{"schemaVersion": 1, "items": []}')$$,
  :'owner', :'k1', :'member'), '另一種變動是另一筆；overflow 可以沒有');
select throws_ok(format($$insert into public.notification_digests (user_id, kitchen_id, actor_id, type, items) values (%L, %L, %L, 'comment', '{"schemaVersion": 1, "items": []}')$$,
  :'member', :'k1', :'owner'), '23514', null, '只收購物清單的兩種');
select throws_ok(format($$insert into public.notification_digests (user_id, kitchen_id, actor_id, type, items) values (%L, %L, %L, 'kitchen_shopping_changed', '{"items": []}')$$,
  :'member', :'k1', :'owner'), '23514', null, '要帶 schemaVersion');
select throws_ok(format($$insert into public.notification_digests (user_id, kitchen_id, actor_id, type, items)
  select %L, %L, %L, 'kitchen_shopping_changed', jsonb_build_object('schemaVersion', 1, 'items', jsonb_agg(jsonb_build_object('name', 'x', 'op', 'add', 'at', now()))) from generate_series(1, 51)$$,
  :'member', :'k1', :'owner'), '23514', null, '最多列 50 樣');
select throws_ok(format($$insert into public.notification_digests (user_id, kitchen_id, actor_id, type, items) values (%L, %L, %L, 'kitchen_shopping_changed', '{"schemaVersion": 1, "items": [], "overflow": {"add": 1}}')$$,
  :'member', :'k1', :'owner'), '23514', null, 'overflow 缺欄位不收');

select tests.login_as(:'owner');
select throws_ok('select * from public.notification_digests', '42501', null, '收件人也讀不到待送');
select throws_ok('update public.notification_digests set deliver_at = now()', '42501', null, '不能改待送');
select throws_ok('delete from public.notification_digests', '42501', null, '不能刪待送');
select throws_ok(format($$insert into public.notification_digests (user_id, kitchen_id, actor_id, type, items) values (%L, %L, %L, 'kitchen_shopping_changed', '{"schemaVersion": 1, "items": []}')$$,
  :'member', :'k1', :'owner'), '42501', null, '不能新增待送');
select tests.logout();
set local role anon;
select throws_ok('select * from public.notification_digests', '42501', null, '沒登入讀不到待送');
set local role service_role;
select throws_ok('select * from public.notification_digests', '42501', null, '服務權限也不能直接讀待送');
reset role;

---------------------------------------------------------------------------
-- 五、通知開關
---------------------------------------------------------------------------
select is((select social_notify from public.user_settings where user_id = :'owner'), '{"schemaVersion": 1}'::jsonb, '預設沒有任何開關（全部開啟）');
select tests.login_as(:'owner');
select is(tests.affected_rows(format($$update public.user_settings set social_notify = '{"schemaVersion": 1, "kitchen_shopping_changed": false, "kitchen_shopping_stocked": false}' where user_id = %L$$, :'owner')), 1, '本人可以改自己的開關');
select throws_ok(format($$update public.user_settings set social_notify = '{"schemaVersion": 1, "nope": false}' where user_id = %L$$, :'owner'), '23514', null, '不認得的類型不收');
select throws_ok(format($$update public.user_settings set social_notify = '{"schemaVersion": 1, "comment": "off"}' where user_id = %L$$, :'owner'), '23514', null, '值只能是布林');
select throws_ok(format($$update public.user_settings set social_notify = '{"comment": false}' where user_id = %L$$, :'owner'), '23514', null, '要帶 schemaVersion');
select is(tests.affected_rows(format($$update public.user_settings set social_notify = '{"schemaVersion": 1}' where user_id = %L$$, :'member')), 0, '改不到家人的開關');
select tests.logout();

select * from finish();
rollback;
