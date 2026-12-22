-- 台灣的日曆：匯入的檢查、誰能讀寫（16 第三節〈字典〉）
begin;
select plan(16);

delete from public.dict_calendar;
delete from public.dishes;
delete from public.dict_ingredients;

-- 小字典：24 節氣＋除夕，一樣食材涵蓋 12 個月
create temp table d as select jsonb_build_object(
  'version', 'c1',
  'ingredients', '[{ "id": "cabbage", "name": "高麗菜", "family": "cabbage-family", "category": "vegetable" }]'::jsonb,
  'techniques', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'aliases', aliases, 'group', technique_group, 'deprecated', deprecated, 'replacedBy', replaced_by)), '[]') from public.dict_techniques),
  'equipmentTypes', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'aliases', aliases, 'category', category, 'deprecated', deprecated, 'replacedBy', replaced_by)), '[]') from public.dict_equipment_types),
  'dishes', '[{ "id": "tang-yuan", "name": "湯圓" }]'::jsonb,
  'calendar', jsonb_build_object(
    'schemaVersion', 1,
    'seasons', '[{ "key": "spring", "months": [3, 4, 5] }, { "key": "summer", "months": [6, 7, 8] }, { "key": "autumn", "months": [9, 10, 11] }, { "key": "winter", "months": [12, 1, 2] }]'::jsonb,
    'holidays', (
      select jsonb_agg(jsonb_build_object('id', 'term-' || n, 'name', t, 'date', jsonb_build_object('type', 'solar_term', 'term', t), 'summary', '說明', 'dishIds', '["tang-yuan"]'::jsonb) order by n)
      from unnest(array['小寒', '大寒', '立春', '雨水', '驚蟄', '春分', '清明', '穀雨', '立夏', '小滿', '芒種', '夏至', '小暑', '大暑', '立秋', '處暑', '白露', '秋分', '寒露', '霜降', '立冬', '小雪', '大雪', '冬至']) with ordinality u (t, n)
    ) || '[{ "id": "new-years-eve", "name": "除夕", "date": { "type": "lunar", "month": 1, "day": 1, "offsetDays": -1 }, "summary": "圍爐", "dishIds": [] }]'::jsonb,
    'items', '[
      { "name": "高麗菜", "group": "vegetable", "months": [12, 1, 2, 3, 4, 5], "origin": "雲林", "note": "清甜", "ingredientId": "cabbage" },
      { "name": "高麗菜", "group": "vegetable", "months": [6, 7, 8, 9, 10, 11], "note": "高山的" }
    ]'::jsonb
  )
) as j;

-- 改掉一處再匯入
create function pg_temp.import_with(p_path text[], p_value jsonb) returns text language sql as
  $$ select private.import_dictionaries(jsonb_set((select j from d), '{calendar}'::text[] || p_path, p_value)) $$;

select lives_ok($$select private.import_dictionaries((select j from d))$$, '匯入日曆');
select is((select data -> 'items' -> 0 ->> 'name' from public.dict_calendar), '高麗菜', '內容存成一列');
select lives_ok($$select pg_temp.import_with('{items,0,note}', '"很甜"')$$, '可以重新匯入');
select is((select data -> 'items' -> 0 ->> 'note' from public.dict_calendar), '很甜', '重新匯入會整份取代');
select lives_ok($$select private.import_dictionaries((select j - 'calendar' from d))$$, '沒帶日曆也能匯入其他字典');
select is((select count(*)::int from public.dict_calendar), 1, '沒帶日曆時保留原本的');

-- 擋下的情況
select throws_ok($$select pg_temp.import_with('{holidays,0,dishIds}', '["mystery"]')$$, '23503', 'calendar_unknown_dish: mystery', '應景菜要在字典裡');
select throws_ok($$select pg_temp.import_with('{items,0,ingredientId}', '"mystery"')$$, '23503', 'calendar_unknown_ingredient: mystery', '食材要在字典裡');
select throws_ok($$select pg_temp.import_with('{holidays,0,date,term}', '"冬至"')$$, '23514', 'calendar_solar_terms_incomplete', '24 節氣不能缺或重複');
select throws_ok($$select pg_temp.import_with('{holidays,0,id}', '"term-2"')$$, '23505', 'calendar_holiday_duplicated: term-2', '節日的 ID 不能重複');
select throws_ok($$select pg_temp.import_with('{items,0,months}', '[12, 1, 2]')$$, '23514', 'calendar_month_empty: 3, 4, 5', '每個月都要有食材');
select throws_ok($$select pg_temp.import_with('{items,0,months}', '[12, 1, 2, 3, 4, 5, 6]')$$, '23505', 'calendar_item_overlap: 高麗菜（6 月）', '同名食材的月份不能重疊');
select throws_ok($$select pg_temp.import_with('{items,0,note}', '" "')$$, '23514', null, '格式不對的擋下（空白的說明）');

-- 權限
select tests.login_as(tests.create_user('calendar-reader@zhusha.test'));
select is((select count(*)::int from public.dict_calendar), 1, '已登入的人可以讀日曆');
select throws_ok($$update public.dict_calendar set data = '{}'$$, '42501', null, 'App 不能改日曆');
select tests.logout();
set local role anon;
select throws_ok($$select * from public.dict_calendar$$, '42501', null, '沒登入的人不能讀');
reset role;

select * from finish();
rollback;
