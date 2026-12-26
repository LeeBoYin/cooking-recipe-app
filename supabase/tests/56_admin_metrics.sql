-- 2-09a 後台與數據：字典審查只列可以列的菜名、一般使用者呼叫不到、匯總不含內容、刪除排在匯總之後
begin;
select plan(40);

select tests.create_user('admin@zhusha.test') as admin \gset
select tests.create_user('a@zhusha.test') as a \gset
select tests.create_user('b@zhusha.test') as b \gset
select tests.create_user('c@zhusha.test') as c \gset
update public.user_profiles set role = 'system_admin' where user_id = :'admin';

select private.uuid_v7() as v1 \gset
select private.uuid_v7() as v2 \gset
select private.uuid_v7() as v3 \gset
select private.uuid_v7() as v4 \gset

-- 沒對到字典的版本：「阿嬤的神秘湯」a、b 兩人寫過；「只有我寫」只有 a；「已對到」有 dish_id
insert into public.versions (id, user_id) values (:'v1', :'a'), (:'v2', :'b'), (:'v3', :'a');
insert into public.cooks (id, user_id, version_id, title, body, cooked_on, status, published_at) values
  (private.uuid_v7(), :'a', :'v1', '阿嬤的神秘湯', '私人內文甲', '2026-11-01', 'published', now()),
  (private.uuid_v7(), :'b', :'v2', ' 阿嬤的神秘湯 ', '私人內文乙', '2026-11-02', 'published', now()),
  (private.uuid_v7(), :'a', :'v3', '只有我寫', '私人內文丙', '2026-11-03', 'published', now());
select private.refresh_unmatched_dish_names();

select is((select count(*)::int from public.unmatched_dish_names), 2, '每日匯總兩個菜名');
select is((select user_count from public.unmatched_dish_names where name_key = '阿嬤的神秘湯'), 2, '空白與大小寫合併、算兩個人');

set local role service_role;
select is((select jsonb_array_length(public.admin_list_unmatched_dishes(:'admin'))), 1, '一個人寫過、沒有通用菜名的不列');
select is((public.admin_list_unmatched_dishes(:'admin') -> 0 ->> 'name'), '阿嬤的神秘湯', '列出的是兩人寫過的菜名');
select ok(public.admin_list_unmatched_dishes(:'admin')::text !~ '私人內文', '字典審查不含紀錄內文');
select ok(public.admin_list_unmatched_dishes(:'admin')::text !~ (:'a' || '|' || :'b'), '字典審查不含使用者 ID');
select throws_ok(format($$select public.admin_list_unmatched_dishes(%L)$$, :'a'), '42501', null, '一般使用者當管理員參數也不行');
select lives_ok(format($$select public.admin_review_dish_name(%L, '阿嬤的神秘湯', 'seen')$$, :'admin'), '標記已看過');
select throws_ok(format($$select public.admin_review_dish_name(%L, '只有我寫', 'skip')$$, :'admin'), 'P0002', null, '只有一個人寫過的不能審查');
select is((select jsonb_array_length(public.admin_list_unmatched_dishes(:'admin'))), 0, '已看過不在「新的」清單');
select is((select jsonb_array_length(public.admin_list_unmatched_dishes(:'admin', 'seen'))), 1, '已看過可另外列出');
reset role;
select is((select count(*)::int from public.admin_audit_logs where action = 'dish_name.review'), 1, '審查寫進操作紀錄');

-- 每日重算保留審查狀態
select private.refresh_unmatched_dish_names();
select is((select review_status from public.unmatched_dish_names where name_key = '阿嬤的神秘湯'), 'seen', '重新匯總不洗掉審查狀態');

-- 有通用菜名的用它分組：兩個人寫不同的長菜名，合成一筆；只有一個人的只列通用菜名
select private.uuid_v7() as v5 \gset
select private.uuid_v7() as v6 \gset
select private.uuid_v7() as v7 \gset
insert into public.versions (id, user_id) values (:'v5', :'a'), (:'v6', :'b'), (:'v7', :'c');
insert into public.cooks (id, user_id, version_id, title, cooked_on, status, published_at) values
  (private.uuid_v7(), :'a', :'v5', '櫛瓜番茄怪怪鍋', '2026-11-04', 'published', now()),
  (private.uuid_v7(), :'b', :'v6', '週末清冰箱鍋', '2026-11-05', 'published', now()),
  (private.uuid_v7(), :'c', :'v7', '阿丙的獨門菜', '2026-11-06', 'published', now());
insert into private.version_suggested_names (version_id, name) values (:'v5', '清冰箱鍋'), (:'v6', '清冰箱鍋'), (:'v7', '獨門燉菜');
select private.refresh_unmatched_dish_names();
select is((select user_count from public.unmatched_dish_names where name_key = '清冰箱鍋'), 2, '通用菜名一樣的算同一筆、兩個人');
select is((select count(*)::int from public.unmatched_dish_names where name_key in ('櫛瓜番茄怪怪鍋', '週末清冰箱鍋')), 0, '原本的菜名不另外算');
set local role service_role;
select ok(public.admin_list_unmatched_dishes(:'admin') @> '[{"name": "清冰箱鍋"}]', '後台看到通用菜名');
select ok(public.admin_list_unmatched_dishes(:'admin')::text !~ '怪怪鍋|週末|阿丙', '不列原本的長菜名；只有一個人的也看不到原文');
select lives_ok(format($$select public.admin_review_dish_name(%L, '清冰箱鍋', 'seen')$$, :'admin'), '通用菜名可以審查');
reset role;

-- 一般使用者、匿名都呼叫不到 admin_*
select tests.login_as(:'a');
select throws_ok($$select public.admin_get_overview(null)$$, '42501', null, '一般使用者呼叫不到總覽');
select throws_ok($$select public.admin_get_product_metrics(null)$$, '42501', null, '一般使用者呼叫不到產品數據');
select throws_ok($$select public.admin_list_ai_matched_dishes(null)$$, '42501', null, '一般使用者呼叫不到抽查清單');
select throws_ok($$select * from public.unmatched_dish_names$$, '42501', null, '一般使用者讀不到菜名匯總表');
select throws_ok($$select * from public.product_metrics_monthly$$, '42501', null, '一般使用者讀不到每月匯總表');
select tests.logout();

-- 每月匯總：全站總數一律產生；分組少於 5 人不產生
insert into public.product_events (analytics_id, session_id, name, props, app_version, platform, installed, at)
select gen_random_uuid(), gen_random_uuid(), 'app.open', '{"schemaVersion":1}'::jsonb, '0.1.0', 'ios', true::boolean, '2026-10-05T01:00:00Z'::timestamptz from generate_series(1, 5)
union all
select gen_random_uuid(), gen_random_uuid(), 'app.open', '{"schemaVersion":1}'::jsonb, '0.1.0', 'android', true::boolean, '2026-10-05T01:00:00Z'::timestamptz from generate_series(1, 2)
union all
select gen_random_uuid(), gen_random_uuid(), 'app.open', '{"schemaVersion":1}'::jsonb, '0.1.0', 'ios', true::boolean, '2025-01-05T01:00:00Z'::timestamptz;
select private.rollup_product_metrics('2026-10');
select is((select value from public.product_metrics_monthly where month = '2026-10' and metric = 'event:app.open' and segment = ''), 7::numeric, '全站總數一律產生（人數少也有）');
select is((select count(*)::int from public.product_metrics_monthly where month = '2026-10' and segment like 'platform:%'), 1, '分組只有人數夠的平台');
select ok(not exists (select 1 from public.product_metrics_monthly where metric ~ '(title|body|text)'), '匯總只有計數指標、沒有內容');

-- continue_cooks 只算有 continue 來源的那一筆：接著做一次、之後自己又做兩次，只算 1
select private.uuid_v7() as v5 \gset
select private.uuid_v7() as c_src \gset
select private.uuid_v7() as c_cont \gset
select private.uuid_v7() as c_again1 \gset
select private.uuid_v7() as c_again2 \gset
insert into public.versions (id, user_id) values (:'v5', :'b');
insert into public.cooks (id, user_id, version_id, title, cooked_on, status, published_at) values
  (:'c_src', :'a', :'v1', '來源', '2026-10-01', 'published', '2026-09-20T01:00:00Z'),
  (:'c_cont', :'b', :'v5', '接著做', '2026-10-02', 'published', '2026-10-02T01:00:00Z'),
  (:'c_again1', :'b', :'v5', '自己又做', '2026-10-09', 'published', '2026-10-09T01:00:00Z'),
  (:'c_again2', :'b', :'v5', '自己再做', '2026-10-16', 'published', '2026-10-16T01:00:00Z');
insert into public.cook_sources (cook_id, kind, source_cook_id) values (:'c_cont', 'continue', :'c_src');
select private.rollup_product_metrics('2026-10');
select is((select value from public.product_metrics_monthly where month = '2026-10' and metric = 'continue_cooks'), 1::numeric, '接著做一次、自己又做兩次，continue_cooks 只算 1');
select is((select value from public.product_metrics_monthly where month = '2026-10' and metric = 'adopt_cooks'), 0::numeric, '沒有收下改法時 adopt_cooks 是 0');

-- 菜名怎麼對到一道菜：四種各算各的，紀錄加起來等於發佈的紀錄；想做用菜名回推
insert into public.dishes (id, origin, name, aliases, match_terms) values ('zz-metric-stew', 'dictionary', '測試怪燉菜', '{}', '{測試怪燉菜}');
update public.versions set dish_id = 'zz-metric-stew', dish_matched_by = 'suffix' where id = :'v5';
select private.uuid_v7() as v_fixed \gset
insert into public.versions (id, user_id, dish_id, dish_matched_by) values (:'v_fixed', :'a', 'zz-metric-stew', 'admin');
insert into public.cooks (id, user_id, version_id, title, cooked_on, status, published_at) values
  (private.uuid_v7(), :'a', :'v_fixed', '修正過的', '2026-10-05', 'published', '2026-10-05T01:00:00Z');
insert into public.wishes (id, user_id, title, dish_id, created_at) values
  (private.uuid_v7(), :'a', '測試怪燉菜', 'zz-metric-stew', '2026-10-03T01:00:00Z'),
  (private.uuid_v7(), :'a', '週末的測試怪燉菜', 'zz-metric-stew', '2026-10-03T01:00:00Z'),
  (private.uuid_v7(), :'a', '別的名字', 'zz-metric-stew', '2026-10-03T01:00:00Z'),
  (private.uuid_v7(), :'a', '沒對到的', null, '2026-10-03T01:00:00Z');
select private.rollup_product_metrics('2026-10');
select results_eq($$select metric, value from public.product_metrics_monthly where month = '2026-10' and metric like 'cooks\_dish\_%' order by 1$$,
  $$values ('cooks_dish_admin', 1::numeric), ('cooks_dish_ai', 0), ('cooks_dish_exact', 0), ('cooks_dish_none', 0), ('cooks_dish_suffix', 3)$$, '紀錄：沒有的種類也有一列 0，後台修正的自己一類');
select results_eq($$select metric, value from public.product_metrics_monthly where month = '2026-10' and metric like 'wishes\_dish\_%' order by 1$$,
  $$values ('wishes_dish_exact', 1::numeric), ('wishes_dish_none', 1), ('wishes_dish_other', 1), ('wishes_dish_suffix', 1)$$, '想做：完全相同、結尾、跟著來源、沒對到各一則');
select is((select sum(value) from public.product_metrics_monthly where month = '2026-10' and metric like 'cooks\_dish\_%'),
  (select value from public.product_metrics_monthly where month = '2026-10' and metric = 'cooks_published'), '各種加起來等於發佈的紀錄');

-- 刪除排在匯總之後：2025-01 的事件超過 13 個月，但那個月還沒匯總（匯總表最新是 2026-10 → 之前的月份算已匯總）
delete from public.product_metrics_monthly;
select private.purge_old_product_events();
select is((select count(*)::int from public.product_events where at < '2025-12-01'), 1, '還沒有任何匯總時，舊事件不刪');
select private.rollup_product_metrics('2026-10');
select private.purge_old_product_events();
select is((select count(*)::int from public.product_events where at < '2025-12-01'), 0, '匯總之後才刪 13 個月前的事件');

-- 分段的列：引導每一步、推播開啟、圖卡分享（取消的不算）。全站次數，一個人做的也列
delete from public.product_metrics_monthly;
select gen_random_uuid() as x \gset
insert into public.product_events (analytics_id, session_id, name, props, app_version, platform, installed, at)
select :'x', gen_random_uuid(), v.name, v.props::jsonb, '0.1.0', 'ios', true, '2026-10-06T01:00:00Z'::timestamptz from (values
  ('onboarding.step', '{"schemaVersion":1,"step":"install","action":"start"}'),
  ('onboarding.step', '{"schemaVersion":1,"step":"install","action":"skip"}'),
  ('onboarding.step', '{"schemaVersion":1,"step":"done","action":"complete"}'),
  ('onboarding.step', '{"schemaVersion":1,"step":"亂寫的","action":"start"}'),
  ('push.toggled', '{"schemaVersion":1,"enabled":true}'),
  ('push.toggled', '{"schemaVersion":1,"enabled":false}'),
  ('footprint.shared', '{"schemaVersion":1,"result":"shared"}'),
  ('footprint.shared', '{"schemaVersion":1,"result":"downloaded"}'),
  ('footprint.shared', '{"schemaVersion":1,"result":"cancelled"}'),
  ('cook_card.shared', '{"schemaVersion":1,"result":"cancelled"}'),
  ('profile_card.shared', '{"schemaVersion":1,"result":"shared"}'),
  ('profile_card.shared', '{"schemaVersion":1,"result":"cancelled"}')
) v(name, props);
select private.rollup_product_metrics('2026-10');
select results_eq($$select metric, segment, value, sample_size from public.product_metrics_monthly
    where month = '2026-10' and segment ~ '^(step|enabled|result):' order by metric, segment$$,
  $$values ('event:footprint.shared', 'result:done', 2::numeric, 1),
    ('event:onboarding.step', 'step:done:complete', 1, 1),
    ('event:onboarding.step', 'step:install:skip', 1, 1),
    ('event:onboarding.step', 'step:install:start', 1, 1),
    ('event:profile_card.shared', 'result:done', 1, 1),
    ('event:push.toggled', 'enabled:true', 1, 1)$$,
  '分段列：取消的分享、關閉推播、不認得的步驟都不算');
select is((select value from public.product_metrics_monthly where month = '2026-10' and metric = 'event:push.toggled' and segment = ''), 2::numeric, '原本的全站次數照舊（開與關都算）');

-- 回填：只補分段列，不改既有的列；重跑結果不變
delete from public.product_metrics_monthly where segment ~ '^(step|enabled|result):';
update public.product_metrics_monthly set value = 999 where month = '2026-10' and metric = 'users_registered';
create temp table before_backfill as select * from public.product_metrics_monthly;
select private.rollup_event_segments(t.month) from (select distinct month from public.product_metrics_monthly) t;
select is((select count(*)::int from public.product_metrics_monthly where segment ~ '^(step|enabled|result):'), 6, '回填補出分段列');
select is_empty($$select * from before_backfill except select * from public.product_metrics_monthly$$, '回填不改既有的列');
create temp table after_backfill as select * from public.product_metrics_monthly;
select private.rollup_event_segments('2026-10');
select results_eq($$select * from public.product_metrics_monthly order by month, metric, segment$$,
  $$select * from after_backfill order by month, metric, segment$$, '重跑結果不變');

set local role service_role;
select ok(public.admin_get_product_metrics(:'admin') @> '[{"metric": "event:push.toggled", "segment": "enabled:true"}]', '後台讀得到分段列');
reset role;
select tests.login_as(:'a');
select throws_ok($$select private.rollup_event_segments('2026-10')$$, '42501', null, '一般使用者不能呼叫');
select tests.logout();

select * from finish();
rollback;
