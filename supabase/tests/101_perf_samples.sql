-- 2-88 效能監控：一般使用者讀寫不了、關掉使用統計的人不收、評等與更新、抽樣、匯總與清理、後台只看得到匯總
begin;
select plan(32);

select tests.create_user('admin@zhusha.test') as admin \gset
select tests.create_user('alice@zhusha.test') as alice \gset
select tests.create_user('bob@zhusha.test') as bob \gset
update public.user_profiles set role = 'system_admin' where user_id = :'admin';
update public.user_settings set analytics_opt_out = true where user_id = :'bob';
-- 本機資料庫可能已經有資料：只看這個測試寫的
delete from public.perf_samples;
delete from public.perf_daily;
update public.app_config set perf_sample_rate = 1;

-- 模擬雲端：服務權限對資料表沒有預設的讀寫權限
revoke all on all tables in schema public from service_role;

---------------------------------------------------------------------------
-- 權限
---------------------------------------------------------------------------
select tests.login_as(:'alice');
select throws_ok('select count(*) from public.perf_samples', '42501', null, '登入的人讀不到原始資料');
select throws_ok('select count(*) from public.perf_daily', '42501', null, '登入的人讀不到每天匯總');
select throws_ok($$insert into public.perf_samples (id, metric, value, rating, screen, source, app_version, platform, installed)
  values (gen_random_uuid(), 'lcp', 1, 'good', 'home', 'cold', '1', 'ios', true)$$, '42501', null, '登入的人不能直接寫');
select throws_ok(format($$select public.track_perf(%L, '1', '', 'ios', true, '[]')$$, :'alice'), '42501', null, '登入的人不能呼叫寫入函式');
select throws_ok('select public.admin_get_perf(null)', '42501', null, '登入的人不能呼叫後台函式');
select tests.logout();

set local role anon;
select throws_ok('select count(*) from public.perf_samples', '42501', null, '沒登入讀不到');
select throws_ok($$delete from public.perf_daily$$, '42501', null, '沒登入寫不了');
reset role;

select ok(not exists (
  select 1 from information_schema.columns
  where table_schema = 'public' and table_name in ('perf_samples', 'perf_daily')
    and column_name ~ 'user|analytics|session|url|path'), '沒有使用者、分析 ID、網址的欄位');

---------------------------------------------------------------------------
-- 寫入
---------------------------------------------------------------------------
select gen_random_uuid() as m1 \gset
set local role service_role;
select is(public.track_perf(:'alice', '0.0.0', 'abc1234', 'ios', true, jsonb_build_array(
  jsonb_build_object('id', :'m1', 'metric', 'inp', 'value', 150, 'screen', 'home', 'source', 'cold'),
  jsonb_build_object('id', gen_random_uuid(), 'metric', 'nav', 'value', 1200, 'screen', 'cook', 'source', 'nav', 'waitMs', 900, 'paintMs', 300, 'cached', false, 'network', '4g')
)), 2, '寫進兩筆');
select is(public.track_perf(:'alice', '0.0.0', 'abc1234', 'ios', true, jsonb_build_array(
  jsonb_build_object('id', :'m1', 'metric', 'inp', 'value', 620, 'screen', 'cook', 'source', 'cold'))), 1, '同一個 ID 再送一次');
select is(public.track_perf(:'bob', '0.0.0', 'abc1234', 'ios', true, jsonb_build_array(
  jsonb_build_object('id', gen_random_uuid(), 'metric', 'lcp', 'value', 1000, 'screen', 'home', 'source', 'cold'))), 0, '關掉使用統計的人一筆都不收');
select is(public.track_perf(gen_random_uuid(), '0.0.0', 'abc1234', 'ios', true, jsonb_build_array(
  jsonb_build_object('id', gen_random_uuid(), 'metric', 'lcp', 'value', 1000, 'screen', 'home', 'source', 'cold'))), 0, '沒有這個帳號就不收');
select throws_ok(format($$select public.track_perf(%L, '0.0.0', '', 'ios', true, '{}')$$, :'alice'), '22023', null, '不是陣列就拒絕');
select throws_ok(format($$select public.track_perf(%L, '0.0.0', '', 'ios', true,
  '[{"id":"01234567-89ab-cdef-0123-456789abcdef","metric":"nav","value":10,"screen":"home","source":"nav"}]')$$, :'alice'),
  '23514', null, '換頁要有等資料與畫畫面');
select throws_ok('select count(*) from public.perf_samples', '42501', null, '服務權限也不能直接讀表');
reset role;

select is((select count(*)::int from public.perf_samples), 2, '更新不會多一筆，bob 的沒進去');
select results_eq($$select value, rating, screen from public.perf_samples where metric = 'inp'$$,
  $$values (620::double precision, 'poor', 'cook')$$, '更新成最後的值，評等重算');
select is((select rating from public.perf_samples where metric = 'nav'), 'fair', '評等由資料庫算');

select is(private.perf_rating('lcp', 2500) || private.perf_rating('cls', 0.2) || private.perf_rating('app_ready', 4001), 'goodfairpoor', '門檻');

update public.app_config set perf_sample_rate = 0;
set local role service_role;
select is(public.track_perf(:'alice', '0.0.0', '', 'ios', true, jsonb_build_array(
  jsonb_build_object('id', gen_random_uuid(), 'metric', 'lcp', 'value', 1000, 'screen', 'home', 'source', 'cold'))), 0, '抽樣比例 0 就不收');
reset role;
update public.app_config set perf_sample_rate = 1;

---------------------------------------------------------------------------
-- 匯總與清理
---------------------------------------------------------------------------
delete from public.perf_samples;
insert into public.perf_samples (id, metric, value, rating, screen, source, app_version, build_id, platform, installed, created_at)
  select gen_random_uuid(), 'lcp', g * 100, 'good', 'home', 'cold', '0.0.0', 'aaa1111', 'ios', true, now() - interval '2 days'
  from generate_series(1, 5) g
  union all
  select gen_random_uuid(), 'lcp', 999, 'good', 'home', 'cold', '0.0.0', 'aaa1111', 'ios', true, now() - interval '91 days'
  union all
  select gen_random_uuid(), 'lcp', 5000, 'poor', 'home', 'cold', '0.0.0', 'bbb2222', 'android', false, now();
select lives_ok('select private.run_daily_maintenance()', '每日維護可以跑');
select is((select count(*)::int from public.error_logs where kind = 'daily_maintenance_failed'
           and location in ('rollup_perf_daily', 'purge_old_perf_samples')), 0, '匯總與清理都沒失敗');
select results_eq($$select sample_count, p50, p75, p95 from public.perf_daily where build_id = 'aaa1111' and day > current_date - 10$$,
  $$values (5, 300::double precision, 400::double precision, 480::double precision)$$, '每天匯總的筆數與百分位數');
select is((select count(*)::int from public.perf_daily where build_id = 'bbb2222'), 0, '今天還沒過完，不匯總');
select is((select count(*)::int from public.perf_samples where value = 999), 0, '超過 90 天的原始資料清掉');
select is((select count(*)::int from public.perf_samples), 6, '90 天內的留著');
select lives_ok('select private.rollup_perf_daily()', '重跑不會重複');
select is((select count(*)::int from public.perf_daily where build_id = 'aaa1111' and day > current_date - 10), 1, '還是一筆');

---------------------------------------------------------------------------
-- 後台
---------------------------------------------------------------------------
set local role service_role;
select throws_ok(format('select public.admin_get_perf(%L)', :'alice'), '42501', null, '不是管理員就拒絕');
select throws_ok(format('select public.admin_get_perf(%L, 8)', :'admin'), '22023', null, '天數只能是 7 或 30');
select is(public.admin_get_perf(:'admin') -> 'summary' -> 'lcp', '{"p75": 475, "count": 6, "rating": "good"}'::jsonb, 'p75 從原始資料算');
select is(
  (select jsonb_agg(v ->> 'build_id') from jsonb_array_elements(public.admin_get_perf(:'admin', 30, 'ios', true) -> 'versions') v),
  '["aaa1111"]'::jsonb, '照平台與有沒有裝到主畫面篩選');
reset role;

select * from finish();
rollback;
