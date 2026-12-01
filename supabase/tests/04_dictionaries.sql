-- 字典：誰能讀寫、匯入的規則（16 第三節〈字典〉）
begin;
select plan(13);

-- 先清空，用一份小字典測（不依賴本機 seed 有沒有匯入）
delete from public.dict_base_dishes;
delete from public.dict_equipment_types;
delete from public.dict_techniques;
delete from public.dict_ingredients;

create temp table d as select $json${
  "version": "v1",
  "ingredients": [
    { "id": "shrimp", "name": { "zh-TW": "蝦仁" }, "aliases": { "zh-TW": ["蝦"] }, "family": "shrimp-family",
      "traits": ["animal", "seafood", "shellfish"], "category": "seafood", "defaultStorage": "freezer", "isPerishable": true },
    { "id": "salt", "name": { "zh-TW": "鹽" }, "family": "salt-family", "category": "seasoning",
      "defaultStorage": "seasoning", "isPerishable": false }
  ],
  "techniques": [{ "id": "stir-fry", "name": { "zh-TW": "炒" }, "group": "heat" }],
  "equipmentTypes": [
    { "id": "wok", "name": { "zh-TW": "炒鍋" }, "category": "cookware", "techniques": ["stir-fry"], "requiresHeatSource": true,
      "isHeatSource": false, "onboarding": { "default": "show" }, "dishwasherSafe": "no", "iconKey": "wok" }
  ],
  "baseDishes": [
    { "id": "fried-shrimp", "name": { "zh-TW": "炒蝦仁" }, "ingredientIds": ["shrimp", "salt"], "techniques": ["stir-fry"],
      "equipmentTypeIds": ["wok"], "difficulty": { "ingredients": 1, "equipment": 1, "time": 1, "technique": 2, "failureRisk": 2 } }
  ]
}$json$::jsonb as j;

select lives_ok($$select private.import_dictionaries((select j from d))$$, '匯入小字典');
select is((select count(*)::int from public.dict_ingredients), 2, '匯入食材');
select is((select count(*)::int from public.dict_base_dishes), 1, '匯入一道菜');
select is((select version from public.dict_version), 'v1', '記下字典版本');

-- 重新匯入：更新內容
update d set j = jsonb_set(jsonb_set(jsonb_set(j, '{version}', '"v2"'), '{ingredients,0,name,zh-TW}', '"蝦子"'), '{ingredients,1,deprecated}', 'true');
select private.import_dictionaries((select j from d));
select is((select name ->> 'zh-TW' from public.dict_ingredients where id = 'shrimp'), '蝦子', '重新匯入會更新內容');
select is((select deprecated from public.dict_ingredients where id = 'salt'), true, '淘汰用標記，不刪除');

-- 擋下的情況
select throws_ok($$select private.import_dictionaries((select jsonb_set(j, '{ingredients}', '[]') from d))$$,
  '23503', null, 'ID 不能從字典檔消失');
select throws_ok($$select private.import_dictionaries((select jsonb_set(j, '{baseDishes,0,ingredientIds}', '["mystery"]') from d))$$,
  '23503', null, '一道菜的食材要存在');
select throws_ok($$select private.import_dictionaries((select jsonb_set(j, '{equipmentTypes,0,techniques}', '["mystery"]') from d))$$,
  '23503', null, '廚具的手法要存在');
select throws_ok($$select private.import_dictionaries((select jsonb_set(j, '{ingredients,0,name}', '{"en": "Shrimp"}') from d))$$,
  '23514', null, '名稱一定要有繁中');

-- 權限
select tests.login_as(tests.create_user('reader@zhusha.test'));
select is((select count(*)::int from public.dict_ingredients), 2, '已登入的人可以讀字典');
select throws_ok($$insert into public.dict_techniques (id, name, technique_group) values ('fake', '{"zh-TW": "假的"}', 'heat')$$, '42501', null, 'App 不能寫字典');
select throws_ok($$select private.import_dictionaries('{"version": "x"}')$$, '42501', null, 'App 不能匯入字典');
select tests.logout();

select * from finish();
rollback;
