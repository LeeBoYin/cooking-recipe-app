-- 食材的介紹：匯入的檢查、誰能讀寫（16 第三節〈字典〉）
begin;
select plan(19);

delete from public.dict_ingredient_guides;

-- 日曆裡一定有高麗菜（字典已匯入）
create temp table g as select '{
  "name": "高麗菜",
  "photos": [{ "file": "cabbage-market.webp", "kind": "market", "alt": "攤子上的高麗菜", "credit": "某人", "license": "CC0", "licenseUrl": "https://example.com/cc0", "sourceUrl": "https://example.com/a" }],
  "about": "清甜", "season": "冬天甜", "pick": "挑結球", "store": "冷藏", "use": "快炒",
  "makes": ["清炒", "水餃", "泡菜", "味噌湯"],
  "references": ["https://example.com/ref"]
}'::jsonb as j;

create function pg_temp.base_data() returns jsonb language sql as $$
  select jsonb_build_object(
    'version', 'g1',
    'ingredients', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'aliases', aliases, 'family', family, 'category', category, 'deprecated', deprecated, 'replacedBy', replaced_by)), '[]') from public.dict_ingredients),
    'techniques', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'aliases', aliases, 'group', technique_group, 'deprecated', deprecated, 'replacedBy', replaced_by)), '[]') from public.dict_techniques),
    'equipmentTypes', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'aliases', aliases, 'category', category, 'deprecated', deprecated, 'replacedBy', replaced_by)), '[]') from public.dict_equipment_types),
    'dishes', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'aliases', aliases, 'relativeIds', relative_ids, 'seasonMonths', season_months, 'deprecated', deprecated, 'replacedBy', replaced_by)), '[]') from public.dishes where origin = 'dictionary')
  )
$$;

create function pg_temp.import_guides(p jsonb) returns text language sql as
  $$ select private.import_ingredient_guides(p)::text $$;

select lives_ok($$select pg_temp.import_guides(jsonb_build_array((select j from g)))$$, '匯入介紹');
select is((select data ->> 'about' from public.dict_ingredient_guides where name = '高麗菜'), '清甜', '一樣一列');
select ok((select not data ? 'references' from public.dict_ingredient_guides), 'references 不匯入');
select lives_ok($$select pg_temp.import_guides(jsonb_build_array(jsonb_set((select j from g), '{about}', '"很甜"')))$$, '可以重新匯入');
select is((select data ->> 'about' from public.dict_ingredient_guides), '很甜', '重新匯入會取代');
select lives_ok($$select private.import_dictionaries(pg_temp.base_data())$$, '沒帶介紹也能匯入其他字典');
select is((select count(*)::int from public.dict_ingredient_guides), 1, '沒帶介紹時保留原本的');
select lives_ok($$select private.import_dictionaries(pg_temp.base_data() || '{"ingredientGuides": []}')$$, '空的清單');
select is((select count(*)::int from public.dict_ingredient_guides), 0, '字典檔拿掉的介紹會刪掉');

-- 照片可以先不放
select lives_ok($$select pg_temp.import_guides(jsonb_build_array(jsonb_set((select j from g), '{photos}', '[]')))$$, '沒有照片也能匯入');

-- 擋下的情況
select throws_ok($$select pg_temp.import_guides(jsonb_build_array(jsonb_set((select j from g), '{name}', '"神秘菜"')))$$, '23503', 'ingredient_guide_unknown_item: 神秘菜', '要對得到當季食材');
select throws_ok($$select pg_temp.import_guides(jsonb_build_array((select j from g), (select j from g)))$$, '23505', 'ingredient_guide_duplicated: 高麗菜', '同一樣不能有兩份');
select throws_ok($$select pg_temp.import_guides(jsonb_build_array(jsonb_set((select j from g), '{photos,0,kind}', '"field"')))$$, '23514', null, '第一張要是市場的樣子');
select throws_ok($$select pg_temp.import_guides(jsonb_build_array((select j from g) #- '{photos,0,sourceUrl}'))$$, '23514', null, 'own 以外要有來源網址');
select throws_ok($$select pg_temp.import_guides(jsonb_build_array(jsonb_set((select j from g), '{makes}', '["清炒"]')))$$, '23514', null, '可以做成至少 2 個');

select pg_temp.import_guides(jsonb_build_array((select j from g)));

-- 權限
select tests.login_as(tests.create_user('guide-reader@zhusha.test'));
select is((select count(*)::int from public.dict_ingredient_guides), 1, '已登入的人可以讀介紹');
select throws_ok($$update public.dict_ingredient_guides set data = '{}'$$, '42501', null, 'App 不能改介紹');
select throws_ok($$delete from public.dict_ingredient_guides$$, '42501', null, 'App 不能刪介紹');
select tests.logout();
set local role anon;
select throws_ok($$select * from public.dict_ingredient_guides$$, '42501', null, '沒登入的人不能讀');
reset role;

select * from finish();
rollback;
