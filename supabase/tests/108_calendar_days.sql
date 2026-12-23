-- 每年的日曆（2-117）：整年寫入、保留放假資料、任務、排程、健康檢查、權限
begin;
select plan(20);

delete from public.calendar_days;
delete from public.background_jobs where kind = 'seasonal_calendar';

-- 某一年整年的資料；p_off 為 null＝辦公日曆還沒公布
create function pg_temp.year_days(p_year int, p_off boolean, p_note text default null) returns jsonb language sql as $$
  select jsonb_agg(jsonb_build_object(
    'date', d::date, 'solar_term', case when d::date = make_date(p_year, 1, 5) then '小寒' end,
    'solar_term_at', case when d::date = make_date(p_year, 1, 5) then '16:23' end,
    'lunar_month', 1, 'lunar_day', 1, 'lunar_leap', false, 'day_off', p_off, 'note', p_note))
  from generate_series(make_date(p_year, 1, 1), make_date(p_year, 12, 31), interval '1 day') d
$$;

-- 排任務：同時只有一個
select private.enqueue_seasonal_calendar();
select private.enqueue_seasonal_calendar();
select is((select count(*)::int from public.background_jobs where kind = 'seasonal_calendar'), 1, '排隊中只有一個日曆任務');
select is((select count(*)::int from cron.job where jobname = 'seasonal-calendar' and schedule = '0 20 1 * *'), 1,
  '每月 2 日台灣時間 4:00 排任務');

select public.claim_background_jobs('seasonal_calendar', 1) -> 0 ->> 'id' as job \gset
select lives_ok(format($$ select public.save_calendar_days(pg_temp.year_days(2028, true, '春節'), %L) $$, :'job'), '寫入一整年');
select is((select count(*)::int from public.calendar_days), 366, '閏年 366 天');
select is((select status from public.background_jobs where id = :'job'), 'done', '任務標成完成');
select is((select solar_term || ' ' || solar_term_at from public.calendar_days where date = '2028-01-05'), '小寒 16:23', '節氣與時刻');

-- 覆寫：有放假資料照新的；沒有就保留原本的
select public.save_calendar_days(pg_temp.year_days(2028, false));
select results_eq(
  $$ select distinct day_off, note from public.calendar_days $$,
  $$ values (false, null::text) $$, '整年覆寫成新的放假資料');
select public.save_calendar_days(pg_temp.year_days(2028, true, '補假'));
select public.save_calendar_days(pg_temp.year_days(2028, null));
select results_eq(
  $$ select distinct day_off, note from public.calendar_days $$,
  $$ values (true, '補假') $$, '這次沒有放假資料時保留原本的');

-- 擋下的情況
select throws_ok($$ select public.save_calendar_days('[]') $$, '22023', 'calendar_days_empty', '空的不收');
select throws_ok($$ select public.save_calendar_days(pg_temp.year_days(2029, null) - 0) $$, '23514', 'calendar_year_incomplete', '少一天不收');
select throws_ok(
  $$ select public.save_calendar_days(jsonb_set(pg_temp.year_days(2029, null), '{1,date}', '"2029-01-01"')) $$,
  '23514', 'calendar_year_incomplete', '日期重複不收');
select throws_ok(
  $$ select public.save_calendar_days(jsonb_set(pg_temp.year_days(2029, null), '{0,solar_term}', '"立春"')) $$,
  '23514', null, '有節氣要有時刻');
select is((select count(*)::int from public.calendar_days), 366, '失敗的沒有寫進任何資料');

-- 健康檢查：只有 12 月（台灣時間）看明年
delete from public.calendar_days;
select public.save_calendar_days(pg_temp.year_days(2027, null));
select ok(private.calendar_missing('2026-12-01 00:00+08'), '12 月起明年只有農曆、沒有放假資料：缺');
select ok(not private.calendar_missing('2026-11-30 23:59+08'), '12 月以前不算');
select public.save_calendar_days(pg_temp.year_days(2027, false));
select ok(not private.calendar_missing('2026-12-01 00:00+08'), '有明年的辦公日曆就好了');
select ok(private.calendar_missing('2027-12-31 23:00+08'), '過一年再看下一年');

-- 權限
select ok(not has_function_privilege('authenticated', 'public.save_calendar_days(jsonb, uuid)', 'execute'), 'App 不能寫日曆');
select ok(has_function_privilege('service_role', 'public.save_calendar_days(jsonb, uuid)', 'execute'), '背景工作可以寫');
select tests.login_as(tests.create_user('calendar-days@zhusha.test'));
select throws_ok($$ select * from public.calendar_days $$, '42501', null, 'App 讀不到日曆表');
select tests.logout();

select * from finish();
rollback;
