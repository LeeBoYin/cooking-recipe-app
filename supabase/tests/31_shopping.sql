-- 快用完了與購物清單：權限、觸發器、add_shopping_items／apply_pantry_changes／stock_shopping_items（16 第三、四、五、七節）
begin;
select plan(120);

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

update public.kitchens set timezone = 'Asia/Taipei' where id in (:'k1', :'k2');
insert into public.dict_ingredients (id, name, family, category, default_storage, is_perishable)
  values ('st-egg', '{"zh-TW": "測試蛋"}', 'st-egg-family', 'other', 'fridge', true),
         ('st-soy', '{"zh-TW": "測試醬油"}', 'st-soy-family', 'seasoning', 'seasoning', false),
         ('st-tofu', '{"zh-TW": "測試豆腐"}', 'st-tofu-family', 'vegetable', 'fridge', true),
         ('st-milk', '{"zh-TW": "測試奶"}', 'st-milk-family', 'other', 'fridge', true);

-- 模擬雲端：服務權限對資料表沒有預設的讀寫權限
revoke all on all tables in schema public from service_role;

select private.uuid_v7() as egg \gset
select private.uuid_v7() as soy \gset
select private.uuid_v7() as custom \gset
select private.uuid_v7() as tofu \gset
select private.uuid_v7() as milk \gset
select private.uuid_v7() as other \gset
select private.uuid_v7() as s_paper \gset
select private.uuid_v7() as s_soy \gset
select private.uuid_v7() as s_other \gset

select tests.login_as(:'owner');
select public.add_pantry_items(:'k1', jsonb_build_array(
  jsonb_build_object('id', :'egg', 'ingredient_id', 'st-egg', 'raw_name', '雞蛋'),
  jsonb_build_object('id', :'soy', 'ingredient_id', 'st-soy', 'raw_name', '醬油'),
  jsonb_build_object('id', :'custom', 'raw_name', '阿嬤的辣醬')));
select tests.login_as(:'stranger');
select public.add_pantry_items(:'k2', jsonb_build_array(
  jsonb_build_object('id', :'other', 'ingredient_id', 'st-egg', 'raw_name', '別人的蛋')));

---------------------------------------------------------------------------
-- 一、快用完了不會動到購物清單
---------------------------------------------------------------------------
select hasnt_column('public', 'shopping_items', 'source', '購物清單沒有來源欄位');
select tests.login_as(:'member');
select is((select running_low from public.pantry_items where id = :'egg'), false, '預設不是快用完了');
select is(
  tests.affected_rows(format($$update public.pantry_items set running_low = true where id = %L$$, :'egg')),
  1, '成員可以標快用完了');
update public.pantry_items set running_low = true where id = :'custom';
select is((select count(*)::int from public.shopping_items where kitchen_id = :'k1'), 0, '標了不會自動加進清單');
select public.add_pantry_items(:'k1', jsonb_build_array(
  jsonb_build_object('id', :'milk', 'ingredient_id', 'st-milk', 'raw_name', '牛奶', 'running_low', true)));
select is((select count(*)::int from public.shopping_items where kitchen_id = :'k1'), 0, '新增時就標快用完了也不加');

-- 自己加的、連到食材的項目：取消標記不會動到
select public.add_shopping_items(:'k1', jsonb_build_array(
  jsonb_build_object('id', :'s_paper', 'raw_name', '阿嬤的辣醬', 'pantry_item_id', :'custom')));
select is((select pantry_item_id from public.shopping_items where id = :'s_paper'), :'custom'::uuid, '加的時候可以連到食材');
update public.pantry_items set running_low = false where id in (:'egg', :'custom');
select is((select count(*)::int from public.shopping_items where kitchen_id = :'k1'), 1, '取消標記不刪清單項目');

-- 食材移除：項目留著、連結設空
select public.remove_pantry_item(:'custom');
select results_eq(
  format($$select raw_name, pantry_item_id from public.shopping_items where kitchen_id = %L$$, :'k1'),
  $$values ('阿嬤的辣醬'::text, null::uuid)$$,
  '食材移除後項目留著，連結設為空');
delete from public.shopping_items where kitchen_id = :'k1';

-- 再加入同一種時清掉快用完了
select tests.logout();
update public.pantry_items set running_low = true where id = :'egg';
select tests.login_as(:'owner');
select public.add_pantry_items(:'k1', jsonb_build_array(
  jsonb_build_object('id', private.uuid_v7(), 'ingredient_id', 'st-egg', 'raw_name', '雞蛋')));
select is((select running_low from public.pantry_items where id = :'egg'), false, '再加入同一種食材時清掉快用完了');

---------------------------------------------------------------------------
-- 二、放哪裡的預設
---------------------------------------------------------------------------
update public.pantry_items set zone = 'freezer' where id = :'egg';
select public.remove_pantry_item(:'egg');
select private.uuid_v7() as egg2 \gset
select public.add_pantry_items(:'k1', jsonb_build_array(
  jsonb_build_object('id', :'egg2', 'ingredient_id', 'st-egg', 'raw_name', '雞蛋')));
select is((select zone from public.pantry_items where id = :'egg2'), 'freezer', '用這個廚房最近一筆同一種食材的放哪裡（含移除的）');
select public.add_pantry_items(:'k1', jsonb_build_array(
  jsonb_build_object('id', :'tofu', 'ingredient_id', 'st-tofu', 'raw_name', '豆腐')));
select is((select zone from public.pantry_items where id = :'tofu'), 'fridge', '沒加過的用字典預設');
select tests.login_as(:'stranger');
select private.uuid_v7() as tofu_k2 \gset
select public.add_pantry_items(:'k2', jsonb_build_array(
  jsonb_build_object('id', :'tofu_k2', 'ingredient_id', 'st-soy', 'raw_name', '醬油')));
select is((select zone from public.pantry_items where id = :'tofu_k2'), 'seasoning', '不看別的廚房的放哪裡');

---------------------------------------------------------------------------
-- 三、add_shopping_items
---------------------------------------------------------------------------
select tests.logout();
delete from public.shopping_items;
delete from public.background_jobs;
select tests.login_as(:'member');
select is(
  (select count(*)::int from public.add_shopping_items(:'k1', jsonb_build_array(
    jsonb_build_object('id', :'s_paper', 'raw_name', ' 衛生紙 '),
    jsonb_build_object('id', :'s_soy', 'ingredient_id', 'st-soy', 'raw_name', '醬油', 'note', '大瓶')))),
  2, '成員一次加兩樣');
select is((select raw_name from public.shopping_items where id = :'s_paper'), '衛生紙', '名稱去掉頭尾空白');
select results_eq(
  format($$select checked, created_by from public.shopping_items where id = %L$$, :'s_soy'),
  format($$values (false, %L::uuid)$$, :'member'),
  '還沒勾、記下是誰加的');
select public.add_shopping_items(:'k1', jsonb_build_array(
  jsonb_build_object('id', private.uuid_v7(), 'raw_name', '衛生紙', 'note', '兩串'),
  jsonb_build_object('id', private.uuid_v7(), 'ingredient_id', 'st-soy', 'raw_name', '黑豆醬油')));
select is((select count(*)::int from public.shopping_items where kitchen_id = :'k1'), 2, '同一種不重複加');
select is((select note from public.shopping_items where id = :'s_paper'), '兩串', '備註有給就更新');
select is((select note from public.shopping_items where id = :'s_soy'), '大瓶', '沒給備註時保留原本的');
select lives_ok(
  format($$select public.add_shopping_items(%L, jsonb_build_array(jsonb_build_object('id', %L, 'raw_name', '衛生紙')))$$,
    :'k1', :'s_paper'),
  '同一個 id 重送沒有問題');
select tests.logout();
select is((select count(*)::int from public.background_jobs), 0, '對不到字典不排背景任務');
select tests.login_as(:'member');
select public.set_my_ingredient_mapping('大豆干', 'st-tofu');
select is(
  (select ingredient_id from public.add_shopping_items(:'k1', jsonb_build_array(
    jsonb_build_object('id', private.uuid_v7(), 'raw_name', '大豆干')))),
  'st-tofu', '套用自己的食材對應');

select throws_ok(
  format($$select public.add_shopping_items(%L, jsonb_build_array(
    jsonb_build_object('id', %L, 'raw_name', '米'), jsonb_build_object('id', %L, 'raw_name', '  ')))$$,
    :'k1', private.uuid_v7(), private.uuid_v7()),
  '23514', null, '有一筆不合格就整批拒絕');
select is((select count(*)::int from public.shopping_items where raw_name = '米'), 0, '整批都沒寫入');
select throws_ok(
  format($$select public.add_shopping_items(%L, (select jsonb_agg(jsonb_build_object('id', private.uuid_v7(), 'raw_name', 'x' || g)) from generate_series(1, 101) g))$$, :'k1'),
  '22023', 'invalid_items', '超過 100 樣被拒絕');
select throws_ok(
  format($$select public.add_shopping_items(%L, '[]')$$, :'k1'), '22023', 'invalid_items', '空的清單被拒絕');

---------------------------------------------------------------------------
-- 四、權限
---------------------------------------------------------------------------
select tests.login_as(:'stranger');
select public.add_shopping_items(:'k2', jsonb_build_array(jsonb_build_object('id', :'s_other', 'raw_name', '別人的鹽')));
select is((select count(*)::int from public.shopping_items where kitchen_id = :'k1'), 0, '非成員讀不到');
select is(tests.affected_rows(format($$update public.shopping_items set checked = true where id = %L$$, :'s_soy')), 0, '非成員改不到');
select is(tests.affected_rows(format($$delete from public.shopping_items where id = %L$$, :'s_soy')), 0, '非成員刪不到');
select is(tests.affected_rows(format($$update public.pantry_items set running_low = true where id = %L$$, :'tofu')), 0, '非成員不能標快用完了');
select throws_ok(
  format($$select public.add_shopping_items(%L, jsonb_build_array(jsonb_build_object('id', %L, 'raw_name', '米')))$$, :'k1', private.uuid_v7()),
  '42501', 'not_a_kitchen_member', '非成員不能加');
select throws_ok(
  format($$select public.apply_pantry_changes(%L, p_remove => array[%L]::uuid[])$$, :'k1', :'tofu'),
  '42501', 'not_a_kitchen_member', '非成員不能套用變更');
select throws_ok(
  format($$select public.stock_shopping_items(%L, p_done => array[%L]::uuid[])$$, :'k1', :'s_soy'),
  '42501', 'not_a_kitchen_member', '非成員不能放進廚房');

select tests.login_as(:'exmember');
select is((select count(*)::int from public.shopping_items), 0, '前成員看不到');

select tests.login_as(:'member');
select is((select count(*)::int from public.shopping_items where kitchen_id = :'k2'), 0, '成員看不到別的廚房');
select throws_ok(
  format($$insert into public.shopping_items (id, kitchen_id, raw_name) values (%L, %L, '米')$$, private.uuid_v7(), :'k1'),
  '42501', null, '不能直接新增');
select is(tests.affected_rows(format($$update public.shopping_items set checked = true, note = '要有機的' where id = %L$$, :'s_soy')), 1, '成員可以改勾選與備註');
select throws_ok(format($$update public.shopping_items set pantry_item_id = %L where id = %L$$, :'tofu', :'s_soy'), '42501', null, '不能改連到的食材');
select throws_ok(format($$update public.shopping_items set kitchen_id = %L where id = %L$$, :'k2', :'s_soy'), '42501', null, '不能搬到別的廚房');
select throws_ok(format($$update public.shopping_items set note = repeat('長', 101) where id = %L$$, :'s_soy'), '23514', null, '備註最多 100 字');
select is(tests.affected_rows(format($$delete from public.shopping_items where id = %L$$, :'s_paper')), 1, '成員可以刪');

select tests.logout();
update public.user_profiles set status = 'suspended' where user_id = :'member';
select tests.login_as(:'member');
select is(tests.affected_rows(format($$delete from public.shopping_items where id = %L$$, :'s_soy')), 0, '停用的帳號不能刪');
select throws_ok(format($$update public.shopping_items set checked = false where id = %L$$, :'s_soy'), '42501', null, '停用的帳號不能改');
select throws_ok(
  format($$select public.stock_shopping_items(%L, p_done => array[%L]::uuid[])$$, :'k1', :'s_soy'),
  '42501', 'account_not_active', '停用的帳號不能呼叫函式');
select tests.logout();
update public.user_profiles set status = 'active' where user_id = :'member';
select ok(not has_function_privilege('anon', 'public.apply_pantry_changes(uuid, jsonb, jsonb, uuid[], jsonb)', 'execute')
  and not has_function_privilege('anon', 'public.add_shopping_items(uuid, jsonb)', 'execute')
  and not has_function_privilege('anon', 'public.stock_shopping_items(uuid, jsonb, uuid[])', 'execute'),
  '沒登入的人不能呼叫');

---------------------------------------------------------------------------
-- 五、apply_pantry_changes
---------------------------------------------------------------------------
delete from public.shopping_items where kitchen_id = :'k1';
select private.uuid_v7() as rice \gset
select tests.login_as(:'owner');
select is(
  (select count(*)::int from public.apply_pantry_changes(
    :'k1',
    p_add => jsonb_build_array(jsonb_build_object('id', :'rice', 'raw_name', '米')),
    p_update => jsonb_build_array(
      jsonb_build_object('id', :'tofu', 'zone', 'freezer', 'want_to_use_soon', true, 'expires_at', '2027-03-01', 'still_there_asked_on', '2026-11-29'),
      jsonb_build_object('id', :'soy', 'running_low', true)),
    p_remove => array[:'milk']::uuid[],
    p_shopping => jsonb_build_array(
      jsonb_build_object('id', private.uuid_v7(), 'raw_name', '衛生紙'),
      jsonb_build_object('id', private.uuid_v7(), 'ingredient_id', 'st-soy', 'raw_name', '醬油', 'note', '兩瓶')))),
  4, '回傳新增、修改、移除到的食材');
select results_eq(
  format($$select zone, want_to_use_soon, expires_at::text, still_there_asked_on::text, expiry_set_on is not null
           from public.pantry_items where id = %L$$, :'tofu'),
  $$values ('freezer'::text, true, '2027-03-01'::text, '2026-11-29'::text, true)$$,
  '修改的欄位都套用');
select is((select status from public.pantry_items where id = :'milk'), 'removed', '移除套用');
select is((select removed_by from public.pantry_items where id = :'milk'), :'owner'::uuid, '記下是誰移除的');
select is((select status from public.pantry_items where id = :'rice'), 'active', '新增套用');
select is((select count(*)::int from public.shopping_items where kitchen_id = :'k1'), 2, '只加指定的購物清單項目');
select results_eq(
  format($$select pantry_item_id, note from public.shopping_items where kitchen_id = %L and ingredient_id = 'st-soy'$$, :'k1'),
  $$values (null::uuid, '兩瓶'::text)$$,
  '同一批標了快用完了也不會自己連過去');

select public.apply_pantry_changes(:'k1', p_update => jsonb_build_array(jsonb_build_object('id', :'tofu', 'expires_at', null)));
select results_eq(
  format($$select expires_at, want_to_use_soon, zone from public.pantry_items where id = %L$$, :'tofu'),
  $$values (null::date, true, 'freezer'::text)$$,
  'null 清掉期限，沒給的欄位不動');

-- 整批拒絕
select throws_ok(
  format($$select public.apply_pantry_changes(%L,
    p_add => jsonb_build_array(jsonb_build_object('id', %L, 'raw_name', '麵')),
    p_update => jsonb_build_array(jsonb_build_object('id', %L, 'want_to_use_soon', false)),
    p_remove => array[%L]::uuid[])$$, :'k1', private.uuid_v7(), :'tofu', :'milk'),
  'P0002', 'pantry_item_not_found', '移除到已經移除的：整批拒絕');
select throws_ok(
  format($$select public.apply_pantry_changes(%L,
    p_update => jsonb_build_array(jsonb_build_object('id', %L, 'want_to_use_soon', false)),
    p_remove => array[%L]::uuid[])$$, :'k1', :'tofu', :'other'),
  'P0002', 'pantry_item_not_found', '別的廚房的食材：整批拒絕');
select is((select want_to_use_soon from public.pantry_items where id = :'tofu'), true, '修改沒有套用');
select is((select count(*)::int from public.pantry_items where raw_name = '麵'), 0, '新增沒有套用');
select throws_ok(
  format($$select public.apply_pantry_changes(%L,
    p_update => jsonb_build_array(jsonb_build_object('id', %L, 'raw_name', '改名')))$$, :'k1', :'tofu'),
  '22023', 'invalid_items', '不能改清單以外的欄位');
select throws_ok(
  format($$select public.apply_pantry_changes(%L,
    p_remove => array[%L]::uuid[],
    p_shopping => jsonb_build_array(jsonb_build_object('id', %L, 'raw_name', '')))$$, :'k1', :'tofu', private.uuid_v7()),
  '23514', null, '最後一步失敗也整批不做');
select is((select status from public.pantry_items where id = :'tofu'), 'active', '前面的移除退回');
select throws_ok(
  format($$select public.apply_pantry_changes(%L)$$, :'k1'), '22023', 'invalid_items', '什麼都沒給被拒絕');
select throws_ok(
  format($$select public.apply_pantry_changes(%L, p_remove => array(select private.uuid_v7() from generate_series(1, 101)))$$, :'k1'),
  '22023', 'invalid_items', '一組超過 100 樣被拒絕');

---------------------------------------------------------------------------
-- 六、stock_shopping_items
---------------------------------------------------------------------------
select tests.logout();
delete from public.shopping_items where kitchen_id = :'k1';
update public.pantry_items set running_low = false where kitchen_id = :'k1';
update public.pantry_items set running_low = true, added_on = '2026-01-01' where id = :'soy';
select private.uuid_v7() as s_milk \gset
select private.uuid_v7() as s_paper2 \gset
select private.uuid_v7() as s_keep \gset
select private.uuid_v7() as s_soy_auto \gset
select tests.login_as(:'member');
select public.add_shopping_items(:'k1', jsonb_build_array(
  jsonb_build_object('id', :'s_soy_auto', 'ingredient_id', 'st-soy', 'raw_name', '醬油', 'pantry_item_id', :'soy'),
  jsonb_build_object('id', :'s_milk', 'ingredient_id', 'st-milk', 'raw_name', '牛奶', 'note', '兩瓶'),
  jsonb_build_object('id', :'s_paper2', 'raw_name', '衛生紙'),
  jsonb_build_object('id', :'s_keep', 'raw_name', '垃圾袋')));

select throws_ok(
  format($$select public.stock_shopping_items(%L, jsonb_build_array(jsonb_build_object('id', %L, 'zone', 'fridge')), array[%L]::uuid[])$$,
    :'k1', :'s_milk', :'s_other'),
  'P0002', 'shopping_item_not_found', '別的廚房的清單項目：整批拒絕');
select throws_ok(
  format($$select public.stock_shopping_items(%L, jsonb_build_array(jsonb_build_object('id', %L)), array[%L]::uuid[])$$,
    :'k1', :'s_milk', :'s_milk'),
  '22023', 'invalid_items', '同一項不能兩組都出現');
select throws_ok(
  format($$select public.stock_shopping_items(%L, jsonb_build_array(
    jsonb_build_object('id', %L, 'zone', 'fridge'), jsonb_build_object('id', %L, 'zone', 'balcony')))$$,
    :'k1', :'s_soy_auto', :'s_milk'),
  '23514', null, '放哪裡不對：整批拒絕');
select is((select count(*)::int from public.shopping_items where kitchen_id = :'k1'), 4, '清單沒動');
select is((select running_low from public.pantry_items where id = :'soy'), true, '食材沒動');
select throws_ok(
  format($$select public.stock_shopping_items(%L)$$, :'k1'), '22023', 'invalid_items', '什麼都沒給被拒絕');

select is(
  (select count(*)::int from public.stock_shopping_items(
    :'k1',
    jsonb_build_array(
      jsonb_build_object('id', :'s_milk', 'zone', 'freezer'),
      jsonb_build_object('id', :'s_soy_auto')),
    array[:'s_paper2']::uuid[])),
  2, '回傳放進廚房的食材');
select results_eq(
  format($$select zone, status, note, created_by from public.pantry_items
           where kitchen_id = %L and ingredient_id = 'st-milk' and status = 'active'$$, :'k1'),
  format($$values ('freezer'::text, 'active'::text, null::text, %L::uuid)$$, :'member'),
  '新的食材放在指定的地方');
select results_eq(
  format($$select running_low, added_on = (now() at time zone 'Asia/Taipei')::date from public.pantry_items where id = %L$$, :'soy'),
  $$values (false, true)$$,
  '已經有的更新加入日期並清掉快用完了');
select results_eq(
  format($$select id from public.shopping_items where kitchen_id = %L$$, :'k1'),
  format($$values (%L::uuid)$$, :'s_keep'),
  '兩組都從清單拿掉，沒選到的留著');
select lives_ok(
  format($$select public.stock_shopping_items(%L, p_done => array[%L]::uuid[])$$, :'k1', :'s_keep'),
  '可以只從清單拿掉');

-- 廚房已經有的：直接更新那一筆
select tests.logout();
-- 兩樣在前面移除過：先復原
update public.pantry_items set status = 'active', removed_at = null, removed_by = null, running_low = false
  where id in (:'tofu', :'custom');
update public.pantry_items set running_low = true, added_on = '2026-01-01', zone = 'fridge' where id in (:'tofu', :'custom');
select private.uuid_v7() as s_custom_new \gset
select private.uuid_v7() as s_tofu_new \gset
select tests.login_as(:'member');
select private.uuid_v7() as s_tofu \gset
select private.uuid_v7() as s_custom \gset
select public.add_shopping_items(:'k1', jsonb_build_array(
  jsonb_build_object('id', :'s_tofu', 'ingredient_id', 'st-tofu', 'raw_name', '豆腐', 'pantry_item_id', :'tofu'),
  jsonb_build_object('id', :'s_custom', 'raw_name', '阿嬤的辣醬', 'pantry_item_id', :'custom')));

select throws_ok(
  format($$select public.stock_shopping_items(%L, jsonb_build_array(
    jsonb_build_object('id', %L, 'zone', 'freezer'), jsonb_build_object('id', %L, 'zone', 'freezer')), array[%L]::uuid[])$$,
    :'k1', :'s_tofu', :'s_custom', :'s_other'),
  'P0002', 'shopping_item_not_found', '有一筆是別的廚房的：整批拒絕');
select results_eq(
  format($$select zone, running_low, added_on::text from public.pantry_items where id in (%L, %L)$$, :'tofu', :'custom'),
  $$values ('fridge'::text, true, '2026-01-01'::text), ('fridge', true, '2026-01-01')$$,
  '已經有的食材沒動');
select throws_ok(
  format($$select public.stock_shopping_items(%L, jsonb_build_array(
    jsonb_build_object('id', %L, 'zone', 'freezer'), jsonb_build_object('id', %L, 'zone', 'balcony')))$$,
    :'k1', :'s_tofu', :'s_custom'),
  '23514', null, '改已有食材時放哪裡不對：整批拒絕');
select is((select zone from public.pantry_items where id = :'tofu'), 'fridge', '前面那一樣也退回');

select is(
  (select count(*)::int from public.stock_shopping_items(
    :'k1',
    jsonb_build_array(
      jsonb_build_object('id', :'s_tofu', 'zone', 'freezer'),
      jsonb_build_object('id', :'s_custom')))),
  2, '回傳更新到的食材');
select results_eq(
  format($$select zone, running_low, added_on = (now() at time zone 'Asia/Taipei')::date from public.pantry_items where id = %L$$, :'tofu'),
  $$values ('freezer'::text, false, true)$$,
  '已有的食材改放哪裡、清掉快用完了、更新加入日期');
select results_eq(
  format($$select zone, running_low, added_on = (now() at time zone 'Asia/Taipei')::date from public.pantry_items where id = %L$$, :'custom'),
  $$values ('fridge'::text, false, true)$$,
  '自訂食材清掉快用完了；沒給放哪裡就不動');
select is((select count(*)::int from public.pantry_items where kitchen_id = :'k1' and raw_name = '阿嬤的辣醬'), 1, '自訂名稱不多一筆');

select public.add_shopping_items(:'k1', jsonb_build_array(
  jsonb_build_object('id', :'s_custom_new', 'raw_name', '  阿嬤的辣醬 ')));
select public.stock_shopping_items(:'k1', jsonb_build_array(jsonb_build_object('id', :'s_custom_new', 'zone', 'seasoning')));
select results_eq(
  format($$select id, zone from public.pantry_items where kitchen_id = %L and raw_name = '阿嬤的辣醬'$$, :'k1'),
  format($$values (%L::uuid, 'seasoning'::text)$$, :'custom'),
  '自己加到清單的同名自訂食材，更新原本那一筆');
select is((select count(*)::int from public.shopping_items where id in (:'s_tofu', :'s_custom', :'s_custom_new')), 0, '放進廚房的從清單拿掉');
select is((select count(*)::int from public.pantry_items where kitchen_id = :'k1' and ingredient_id = 'st-tofu' and status = 'active'), 1, '字典食材也只有一筆');

---------------------------------------------------------------------------
-- 七、排序、改名、復原
---------------------------------------------------------------------------
select tests.logout();
delete from public.shopping_items where kitchen_id = :'k1';
update public.pantry_items set running_low = false where kitchen_id = :'k1';
select private.uuid_v7() as r_a \gset
select private.uuid_v7() as r_b \gset
select private.uuid_v7() as r_c \gset
select tests.login_as(:'member');
select public.add_shopping_items(:'k1', jsonb_build_array(
  jsonb_build_object('id', :'r_a', 'raw_name', '鋁箔紙'),
  jsonb_build_object('id', :'r_b', 'ingredient_id', 'st-egg', 'raw_name', '雞蛋', 'note', '一盒')));
select results_eq(
  format($$select id, sort_key from public.shopping_items where kitchen_id = %L order by sort_key$$, :'k1'),
  format($$values (%L::uuid, 1::float8), (%L::uuid, 2::float8)$$, :'r_a', :'r_b'),
  '一次加幾樣，照順序排在後面');
select private.uuid_v7() as r_tofu \gset
select public.add_shopping_items(:'k1', jsonb_build_array(jsonb_build_object(
  'id', :'r_tofu', 'ingredient_id', 'st-tofu', 'raw_name', '豆腐', 'pantry_item_id', :'tofu')));
select is((select sort_key from public.shopping_items where id = :'r_tofu'), 3::float8, '另外加的也排在最後');

select is(tests.affected_rows(format($$update public.shopping_items set sort_key = 0.5 where id = %L$$, :'r_b')), 1, '成員可以改順序');
select public.add_shopping_items(:'k1', jsonb_build_array(jsonb_build_object('id', :'r_c', 'raw_name', '保鮮膜')));
select is((select sort_key from public.shopping_items where id = :'r_c'), 4::float8, '新項目是目前最大值加一');
select throws_ok(format($$update public.shopping_items set sort_key = null where id = %L$$, :'r_c'), '23502', null, '順序不能清空');
select throws_ok(format($$update public.shopping_items set sort_key = 'NaN' where id = %L$$, :'r_c'), '23514', null, '順序要是一般的數字');

select is(tests.affected_rows(format(
  $$update public.shopping_items set raw_name = ' 烘焙紙 ', ingredient_id = null where id = %L$$, :'r_a')), 1, '成員可以改名稱');
select is((select raw_name from public.shopping_items where id = :'r_a'), '烘焙紙', '改名也去掉頭尾空白');
select throws_ok(format($$update public.shopping_items set raw_name = ' 保鮮膜 ' where id = %L$$, :'r_a'),
  '23505', null, '改成清單上已經有的同名項目會被擋');
select throws_ok(format($$update public.shopping_items set raw_name = '蛋', ingredient_id = 'st-egg' where id = %L$$, :'r_a'),
  '23505', null, '改成清單上已經有的同一種食材會被擋');
select throws_ok(format($$update public.shopping_items set raw_name = '  ' where id = %L$$, :'r_a'), '23514', null, '名稱不能是空的');
select throws_ok(format($$update public.shopping_items set ingredient_id = 'st-none' where id = %L$$, :'r_a'), '23503', null, '只能對應字典有的');

update public.shopping_items set raw_name = '板豆腐' where id = :'r_tofu';
select results_eq(
  format($$select pantry_item_id from public.shopping_items where id = %L$$, :'r_tofu'),
  format($$values (%L::uuid)$$, :'tofu'),
  '同一種食材只換叫法，連結留著');
update public.shopping_items set raw_name = '垃圾袋', ingredient_id = null where id = :'r_tofu';
select is((select pantry_item_id from public.shopping_items where id = :'r_tofu'), null::uuid, '改成別樣東西就和原本的食材脫鉤');

-- 復原：刪掉再用同一個 id 加回原本的位置
delete from public.shopping_items where id = :'r_tofu';
select private.uuid_v7() as r_low \gset
select public.add_shopping_items(:'k1', jsonb_build_array(jsonb_build_object(
  'id', :'r_low', 'ingredient_id', 'st-tofu', 'raw_name', '豆腐', 'note', '嫩的', 'sort_key', 1.5, 'checked', true,
  'pantry_item_id', :'tofu')));
select results_eq(
  format($$select note, sort_key, checked, pantry_item_id from public.shopping_items where id = %L$$, :'r_low'),
  format($$values ('嫩的'::text, 1.5::float8, true, %L::uuid)$$, :'tofu'),
  '復原回到原本的位置、勾選與連結');
delete from public.shopping_items where id = :'r_low';
select public.add_shopping_items(:'k1', jsonb_build_array(jsonb_build_object(
  'id', :'r_low', 'ingredient_id', 'st-tofu', 'raw_name', '豆腐', 'pantry_item_id', :'tofu_k2')));
select is((select pantry_item_id from public.shopping_items where id = :'r_low'), null::uuid, '不能連到別的廚房的食材');

select tests.login_as(:'stranger');
select is(tests.affected_rows(format($$update public.shopping_items set raw_name = '偷改', sort_key = 0 where id = %L$$, :'r_c')),
  0, '非成員改不到名稱與順序');

---------------------------------------------------------------------------
-- 八、restore_pantry_items
---------------------------------------------------------------------------
select tests.logout();
select private.uuid_v7() as b_a \gset
select private.uuid_v7() as b_b \gset
select private.uuid_v7() as b_again \gset
select tests.login_as(:'member');
select public.add_pantry_items(:'k1', jsonb_build_array(
  jsonb_build_object('id', :'b_a', 'raw_name', '米'),
  jsonb_build_object('id', :'b_b', 'raw_name', '麵')));
select public.apply_pantry_changes(:'k1', p_remove => array[:'b_a', :'b_b']::uuid[]);

select tests.login_as(:'stranger');
select throws_ok(
  format($$select public.restore_pantry_items(array[%L]::uuid[])$$, :'b_a'),
  'P0002', 'pantry_item_not_found', '非成員不能復原');
select tests.login_as(:'exmember');
select throws_ok(
  format($$select public.restore_pantry_items(array[%L]::uuid[])$$, :'b_a'),
  'P0002', 'pantry_item_not_found', '前成員不能復原');

select tests.login_as(:'member');
select throws_ok(
  format($$select public.restore_pantry_items(array[%L, %L]::uuid[])$$, :'b_a', :'other'),
  'P0002', 'pantry_item_not_found', '有一樣是別的廚房的：整批拒絕');
select is((select count(*)::int from public.pantry_items where id in (:'b_a', :'b_b') and status = 'removed'), 2, '一樣都沒復原');
select throws_ok($$select public.restore_pantry_items('{}')$$, '22023', 'invalid_items', '空的被拒絕');
select throws_ok($$select public.restore_pantry_items(null)$$, '22023', 'invalid_items', '沒給被拒絕');
select throws_ok($$select public.restore_pantry_items(array[null]::uuid[])$$, '22023', 'invalid_items', '有空值被拒絕');
select throws_ok(
  $$select public.restore_pantry_items(array(select private.uuid_v7() from generate_series(1, 101)))$$,
  '22023', 'invalid_items', '超過 100 樣被拒絕');

select tests.logout();
update public.user_profiles set status = 'suspended' where user_id = :'member';
select tests.login_as(:'member');
select throws_ok(
  format($$select public.restore_pantry_items(array[%L]::uuid[])$$, :'b_a'),
  '42501', 'account_not_active', '停用的帳號不能復原');
select tests.logout();
update public.user_profiles set status = 'active' where user_id = :'member';
select ok(not has_function_privilege('anon', 'public.restore_pantry_items(uuid[])', 'execute'), '沒登入的人不能批次復原');

select tests.login_as(:'member');
select is(
  (select count(*)::int from public.restore_pantry_items(array[:'b_a', :'b_b', :'b_a']::uuid[])),
  2, '一次復原兩樣（重複的只算一次）');
select is((select count(*)::int from public.pantry_items
  where id in (:'b_a', :'b_b') and status = 'active' and removed_at is null and removed_by is null), 2, '都回到廚房');

-- 同一種食材已經又被加回來：併進現有那一筆
select public.apply_pantry_changes(:'k1', p_remove => array[:'tofu']::uuid[]);
select public.add_pantry_items(:'k1', jsonb_build_array(
  jsonb_build_object('id', :'b_again', 'ingredient_id', 'st-tofu', 'raw_name', '豆腐')));
select results_eq(
  format($$select id from public.restore_pantry_items(array[%L]::uuid[])$$, :'tofu'),
  format($$values (%L::uuid)$$, :'b_again'),
  '回傳現有的那一筆');
select is((select status from public.pantry_items where id = :'tofu'), 'removed', '被復原的那一筆維持移除');

---------------------------------------------------------------------------
-- 九、刪除與即時同步
---------------------------------------------------------------------------
select tests.logout();
delete from public.shopping_items where kitchen_id = :'k1';
update public.pantry_items set running_low = false where kitchen_id = :'k1';
select private.uuid_v7() as s_last \gset
select tests.login_as(:'member');
select public.add_shopping_items(:'k1', jsonb_build_array(jsonb_build_object(
  'id', :'s_last', 'ingredient_id', 'st-soy', 'raw_name', '醬油', 'pantry_item_id', :'soy')));
select tests.logout();
update public.pantry_items set status = 'removed', removed_at = now() - interval '31 days' where id = :'soy';
select is(private.purge_removed_pantry_items() >= 1, true, '每日維護清掉移除的食材');
select is((select count(*)::int from public.shopping_items where kitchen_id = :'k1' and ingredient_id = 'st-soy'), 1, '清單項目留著');
select lives_ok(format($$delete from auth.users where id = %L$$, :'member'), '刪掉成員帳號不受購物清單影響');
select lives_ok(format($$delete from public.kitchens where id = %L$$, :'k1'), '刪廚房時一起刪');
select is((select count(*)::int from public.shopping_items where kitchen_id = :'k1'), 0, '購物清單跟著廚房刪掉');
select ok(
  exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'shopping_items'),
  '購物清單的變動會即時推給同廚房的成員');

select * from finish();
rollback;
