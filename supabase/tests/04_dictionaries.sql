-- 字典：誰能讀寫、匯入的規則（16 第三節〈字典〉）
begin;
select plan(19);

-- 先清空，用一份小字典測（不依賴本機 seed 有沒有匯入）
delete from public.dishes;
delete from public.dict_equipment_types;
delete from public.dict_techniques;
delete from public.dict_ingredients;

create temp table d as select $json${
  "version": "v1",
  "ingredients": [
    { "id": "shrimp", "name": "蝦仁", "aliases": ["蝦"], "family": "shrimp-family", "category": "seafood", "seasonMonths": [5, 6] },
    { "id": "salt", "name": "鹽", "family": "salt-family", "category": "seasoning" }
  ],
  "techniques": [{ "id": "stir-fry", "name": "炒", "aliases": [], "group": "heat" }],
  "equipmentTypes": [{ "id": "wok", "name": "炒鍋", "aliases": ["中華鍋"], "category": "cookware" }],
  "dishes": [
    { "id": "fried-shrimp", "name": "炒蝦仁", "aliases": ["清炒 蝦仁", "ＢＢＱ蝦"], "relativeIds": ["shrimp-egg"], "seasonMonths": [] },
    { "id": "shrimp-egg", "name": "蝦仁炒蛋", "aliases": [], "relativeIds": ["fried-shrimp"] }
  ]
}$json$::jsonb as j;

select lives_ok($$select private.import_dictionaries((select j from d))$$, '匯入小字典');
select is((select count(*)::int from public.dict_ingredients), 2, '匯入食材');
select is((select count(*)::int from public.dishes where origin = 'dictionary'), 2, '匯入一道菜');
select is((select match_terms from public.dishes where id = 'fried-shrimp'),
  private.match_terms('炒蝦仁', array['清炒蝦仁', 'bbq蝦']), '比對鍵：全形轉半形、去空白、英文轉小寫');
select is((select version from public.dict_version), 'v1', '記下字典版本');

-- 重新匯入：更新內容
update d set j = jsonb_set(jsonb_set(jsonb_set(j, '{version}', '"v2"'), '{ingredients,0,name}', '"蝦子"'), '{ingredients,1,deprecated}', 'true');
select private.import_dictionaries((select j from d));
select is((select name from public.dict_ingredients where id = 'shrimp'), '蝦子', '重新匯入會更新內容');
select is((select deprecated from public.dict_ingredients where id = 'salt'), true, '淘汰用標記，不刪除');

-- 淘汰項目的說法可以交給替代的項目
select lives_ok($$select private.import_dictionaries((select jsonb_set(j, '{ingredients,0,aliases}', '["鹽"]') from d))$$,
  '淘汰項目的名稱可以變成別人的別名');

-- 新長出來的菜不受匯入影響
insert into public.dishes (id, origin, name, match_terms) values ('e-new', 'emerged', '蝦仁蓋飯', array['蝦仁蓋飯']);
select lives_ok($$select private.import_dictionaries((select j from d))$$, '字典檔不用列新長出來的菜');

-- 擋下的情況
select throws_ok($$select private.import_dictionaries((select jsonb_set(j, '{ingredients}', '[]') from d))$$,
  '23503', null, 'ID 不能從字典檔消失');
select throws_ok($$select private.import_dictionaries((select jsonb_set(j, '{dishes}', j -> 'dishes' || '[{"id": "e-new", "name": "撞名"}]') from d))$$,
  '23505', null, '字典的菜不能撞到新長出來的菜');
select throws_ok($$select private.import_dictionaries((select jsonb_set(j, '{dishes,0,relativeIds}', '["mystery"]') from d))$$,
  '23503', null, '近親要存在');
select throws_ok($$select private.import_dictionaries((select jsonb_set(j, '{dishes,1,aliases}', '["bbq 蝦"]') from d))$$,
  '23505', null, '同一個別名不能出現在兩道菜');
select throws_ok($$select private.import_dictionaries((select jsonb_set(j, '{equipmentTypes}', j -> 'equipmentTypes' || '[{"id": "pan", "name": "中華鍋", "category": "cookware"}]') from d))$$,
  '23505', null, '廚具的名稱與別名也不能共用');
select throws_ok($$select private.import_dictionaries((select jsonb_set(j, '{ingredients,0,name}', '" "') from d))$$,
  '23514', null, '名稱不能是空的');

-- 權限
select tests.login_as(tests.create_user('reader@zhusha.test'));
select is((select count(*)::int from public.dict_ingredients), 2, '已登入的人可以讀字典');
select is((select count(*)::int from public.dishes), 3, '已登入的人可以讀一道菜');
select throws_ok($$insert into public.dishes (id, origin, name, match_terms) values ('fake', 'dictionary', '假的', '{}')$$, '42501', null, 'App 不能寫字典');
select throws_ok($$select private.import_dictionaries('{"version": "x"}')$$, '42501', null, 'App 不能匯入字典');
select tests.logout();

select * from finish();
rollback;
