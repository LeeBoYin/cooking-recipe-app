-- 1-22 菜名建議：suggest_dish_names、dish_name_in_text
begin;
select plan(22);

select tests.create_user('alice@zhusha.test') as alice \gset
select tests.create_user('bob@zhusha.test') as bob \gset
select private.uuid_v7() as va \gset
select private.uuid_v7() as vb \gset
select private.uuid_v7() as c1 \gset
select private.uuid_v7() as c2 \gset
select private.uuid_v7() as c3 \gset
select private.uuid_v7() as c4 \gset
select private.uuid_v7() as c5 \gset
select private.uuid_v7() as c6 \gset
select private.uuid_v7() as cb \gset

insert into public.dishes (id, origin, name, aliases, match_terms, deprecated) values
  ('t-hongshao', 'dictionary', '測燒肉', '{測坡肉}', private.match_terms('測燒肉', '{測坡肉}'), false),
  ('t-hongshaoyu', 'dictionary', '測燒魚頭', '{}', private.match_terms('測燒魚頭', '{}'), false),
  ('t-old', 'dictionary', '測燒舊菜', '{}', private.match_terms('測燒舊菜', '{}'), true),
  ('t-pct', 'dictionary', '測100%果汁', '{}', private.match_terms('測100%果汁', '{}'), false),
  ('t-under', 'dictionary', '測甲_乙菜', '{}', private.match_terms('測甲_乙菜', '{}'), false),
  ('t-abc', 'dictionary', '測甲丙乙菜', '{}', private.match_terms('測甲丙乙菜', '{}'), false),
  ('t-san', 'dictionary', '測三杯', '{測三杯翅}', private.match_terms('測三杯', '{測三杯翅}'), false),
  ('t-ji', 'dictionary', '測湯', '{}', private.match_terms('測湯', '{}'), false),
  ('t-lu', 'dictionary', '測滷飯', '{測魯飯}', private.match_terms('測滷飯', '{測魯飯}'), false);

insert into public.versions (id, user_id) values (:'va', :'alice'), (:'vb', :'bob');
insert into public.cooks (id, user_id, version_id, title, cooked_on, status, published_at) values
  (:'c1', :'alice', :'va', '測燒肉加蛋', '2026-11-01', 'published', now()),
  (:'c2', :'alice', :'va', '測燒獅子頭', '2026-11-20', 'published', now()),
  (:'c3', :'alice', :'va', '測燒獅子頭', '2026-11-10', 'published', now()),
  (:'c4', :'alice', :'va', '測燒肉', '2026-10-01', 'published', now()),
  (:'cb', :'bob', :'vb', '測燒鮑伯菜', '2026-11-25', 'published', now());
insert into public.cooks (id, user_id, version_id, title, cooked_on, status, published_at, deleted_at) values
  (:'c5', :'alice', :'va', '測燒已刪除', '2026-11-26', 'published', now(), now());
insert into public.cooks (id, user_id, title, cooked_on) values (:'c6', :'alice', '測燒草稿', '2026-11-27');

-- 權限
set local role anon;
select throws_ok($$select public.suggest_dish_names('測燒')$$, '42501', null, '沒登入不能呼叫 suggest_dish_names');
select throws_ok($$select public.dish_name_in_text('測燒肉')$$, '42501', null, '沒登入不能呼叫 dish_name_in_text');
reset role;

select tests.login_as(:'alice');

-- 自己的在前（最近做的在前、同名去重），再來字典（短的在前），淘汰的、別人的、草稿、已刪除的不出現
select is(
  (select array_agg(n order by o) from public.suggest_dish_names('測燒', 10) with ordinality s (n, o)),
  array['測燒獅子頭', '測燒肉加蛋', '測燒肉', '測燒魚頭'],
  '自己的在前；與字典同名只留自己的一筆；淘汰、別人、草稿、已刪除的都沒有');
select is((select count(*)::int from public.suggest_dish_names('測燒', 2)), 2, 'p_limit 限制筆數');
select is((select count(*)::int from public.suggest_dish_names('測燒')), 4, '預設最多 5 筆');
select is(
  (select array_agg(n order by o) from public.suggest_dish_names('測坡', 5) with ordinality s (n, o)),
  array['測燒肉'], '別名也找得到，回的是字典的菜名');
select is(
  (select array_agg(n order by o) from public.suggest_dish_names('測魯', 5) with ordinality s (n, o)),
  array['測滷飯'], '別名（測魯飯）→ 測滷飯');
select is(
  (select array_agg(n order by o) from public.suggest_dish_names('  測 燒魚 ', 5) with ordinality s (n, o)),
  array['測燒魚頭'], '輸入先正規化（空白不算）');
select is(
  (select array_agg(n order by o) from public.suggest_dish_names('ｚｚｑｑ', 5) with ordinality s (n, o)),
  null, '全形英文正規化後沒有符合');
select is((select count(*)::int from public.suggest_dish_names('')), 0, '空字串沒有建議');
select is((select count(*)::int from public.suggest_dish_names('   ')), 0, '全是空白沒有建議');
select is((select count(*)::int from public.suggest_dish_names(null)), 0, 'null 沒有建議');

-- % 與 _ 當一般字元
select is((select array_agg(s) from public.suggest_dish_names('%') s), array['測100%果汁'], '% 照字面比對，不是萬用字元');
select is((select array_agg(s) from public.suggest_dish_names('測甲_乙') s), array['測甲_乙菜'], '_ 照字面比對，不會當成任一字元');
select is((select count(*)::int from public.suggest_dish_names('\')), 0, '反斜線照字面比對');

-- 別人看不到我的菜名
select tests.login_as(:'bob');
select is(
  (select array_agg(n order by o) from public.suggest_dish_names('測燒', 10) with ordinality s (n, o)),
  array['測燒鮑伯菜', '測燒肉', '測燒魚頭'], '只看得到自己的菜名，加上字典');

-- dish_name_in_text
select tests.login_as(:'alice');
select is(public.dish_name_in_text('阿嬤的測燒肉食譜 | 超簡單'), '測燒肉', '標題裡找到字典菜名');
select is(public.dish_name_in_text('Ｑ彈的測坡肉做法'), '測燒肉', '別名也算，回字典的菜名');
select is(public.dish_name_in_text('測三杯翅與測湯'), '測三杯', '取最長的詞（測三杯翅 → 測三杯，勝過測湯）');
select is(public.dish_name_in_text('完全沒有菜名的標題'), null, '沒有就回 null');
select is(public.dish_name_in_text('舊菜 測燒舊菜 做法'), null, '淘汰的不算');
select is(public.dish_name_in_text(null), null, 'null 回 null');

select * from finish();
rollback;
