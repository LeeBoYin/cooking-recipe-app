-- 後台的總覽與錯誤紀錄（2-135；02 N）。M 系統管理員；V、W 一般人
begin;
select plan(41);

select tests.create_user('m@zhusha.test') as m \gset
select tests.create_user('v@zhusha.test') as v \gset
select tests.create_user('w@zhusha.test') as w \gset
update public.user_profiles set role = 'user' where role = 'system_admin';
update public.user_profiles set role = 'system_admin' where user_id = :'m';

-- 清掉本機原本的資料，結果才固定
delete from public.error_logs;
delete from cron.job_run_details;
delete from public.posts where kind = 'seasonal';
delete from public.seasonal_cards;
delete from public.unmatched_dish_names;
delete from public.ai_usage_alerts;

-- 寫一筆錯誤紀錄（p_ago＝多久以前）
create function pg_temp.log(p_source text, p_kind text, p_severity text, p_ago interval, p_count int default 1,
  p_location text default 'x', p_version text default null, p_platform text default null, p_analytics uuid default null)
returns void language sql as $$
  insert into public.error_logs (source, kind, location, severity, count, first_at, last_at, app_version, platform, analytics_id)
  values (p_source, p_kind, p_location, p_severity, p_count, now() - p_ago, now() - p_ago, p_version, p_platform, p_analytics);
$$;
create function pg_temp.errors(p_admin uuid, p_days int default 7, p_critical boolean default false) returns jsonb
  language sql as $$ select public.admin_list_errors(p_admin, p_days, p_critical) $$;
create function pg_temp.run(p_admin uuid, p_id text) returns jsonb
  language sql as $$ select r from jsonb_array_elements(public.admin_list_errors(p_admin) -> 'runs') r where r ->> 'id' = p_id $$;
create function pg_temp.overview(p_admin uuid, p_key text) returns jsonb
  language sql as $$ select public.admin_get_overview(p_admin) -> p_key $$;

-- 權限
select tests.login_as(:'v');
select throws_ok(format($$select public.admin_list_errors('%s')$$, :'m'), '42501', null, '一般使用者呼叫不到錯誤紀錄');
select throws_ok($$select * from private.scheduled_runs()$$, '42501', null, '一般使用者呼叫不到排程的時間');
select tests.logout();
set local role anon;
select throws_ok(format($$select public.admin_list_errors('%s')$$, :'m'), '42501', null, '匿名呼叫不到錯誤紀錄');
reset role;
set local role service_role;
select throws_ok(format($$select public.admin_list_errors('%s')$$, :'v'), '42501', 'forbidden', '不是管理員的 id 不行');
select lives_ok(format($$select public.admin_list_errors('%s')$$, :'m'), '服務權限帶管理員的 id 可以');
reset role;
update public.user_profiles set status = 'suspended' where user_id = :'m';
select throws_ok(format($$select public.admin_list_errors('%s')$$, :'m'), '42501', 'forbidden', '停用的管理員不行');
update public.user_profiles set status = 'active' where user_id = :'m';
select throws_ok(format($$select public.admin_list_errors('%s', 8)$$, :'m'), '22023', 'invalid_input', '天數只有 7 與 30');
select throws_ok(format($$select public.admin_list_errors('%s', null)$$, :'m'), '22023', 'invalid_input', '天數不能是空的');

-- 排程上次成功的時間
select is(pg_temp.errors(:'m') -> 'errors', '[]'::jsonb, '沒有錯誤是空的');
select is(pg_temp.errors(:'m') -> 'runs',
  '[{"id": "maintenance", "last_ok_at": null, "stale": false}, {"id": "weekly", "last_ok_at": null, "stale": false}, {"id": "backup", "last_ok_at": null, "stale": false}]'::jsonb,
  '從沒回報過的沒有時間，也不標成過期');
select ok('maintenance_missing' = any (private.health_problems()), '每日維護從沒成功過，健康檢查照樣算狀況');
select pg_temp.log('cron', 'daily_maintenance_ok', 'info', interval '25 hours');
select pg_temp.log('cron', 'weekly_wake_ok', 'info', interval '7 days');
select pg_temp.log('backup', 'backup_ok', 'info', interval '47 hours');
select is((select count(*)::int from jsonb_array_elements(pg_temp.errors(:'m') -> 'runs') r where (r ->> 'stale')::boolean), 0, '期限內的都沒過期');
select is((pg_temp.run(:'m', 'backup') ->> 'last_ok_at')::timestamptz, now() - interval '47 hours', '回上次成功的時間');
select is(pg_temp.errors(:'m') -> 'errors', '[]'::jsonb, '成功的紀錄（info）不列進錯誤');
update public.error_logs set last_at = now() - interval '27 hours' where kind = 'daily_maintenance_ok';
select is(pg_temp.run(:'m', 'maintenance') ->> 'stale', 'true', '每日維護超過 26 小時');
update public.error_logs set last_at = now() - interval '9 days' where kind = 'weekly_wake_ok';
select is(pg_temp.run(:'m', 'weekly') ->> 'stale', 'true', '每週喚醒超過 8 天');
update public.error_logs set last_at = now() - interval '49 hours' where kind = 'backup_ok';
select is(pg_temp.run(:'m', 'backup') ->> 'stale', 'true', '備份超過 2 天');
select is(private.health_problems() @> '{maintenance_missing,weekly_missing,backup_stale}', true, '和健康檢查同一個判斷');

-- 合併成一種一列，不回分析 ID
select pg_temp.log('client', 'load_failed', 'warning', interval '3 days', 2, '/feed', '1.0', 'ios', '018f0000-0000-7000-8000-00000000aaaa');
select pg_temp.log('client', 'load_failed', 'warning', interval '1 hour', 3, '/feed', '1.0', 'ios', '018f0000-0000-7000-8000-00000000bbbb');
select is(jsonb_array_length(pg_temp.errors(:'m') -> 'errors'), 1, '不同分析 ID 的同一種錯誤合成一列');
select is((pg_temp.errors(:'m') #> '{errors,0}') - '{first_at,last_at}'::text[],
  '{"source": "client", "kind": "load_failed", "location": "/feed", "severity": "warning", "app_version": "1.0", "platform": "ios", "count": 5}'::jsonb,
  '次數加總，欄位只有這些');
select is((pg_temp.errors(:'m') #>> '{errors,0,first_at}')::timestamptz, now() - interval '3 days', '第一次的時間');
select is((pg_temp.errors(:'m') #>> '{errors,0,last_at}')::timestamptz, now() - interval '1 hour', '最近一次的時間');
select ok(pg_temp.errors(:'m')::text !~ 'analytics|aaaa|bbbb', '不回分析 ID');
select pg_temp.log('client', 'load_failed', 'critical', interval '2 hours', 1, '/feed', '1.0', 'ios');
select pg_temp.log('client', 'load_failed', 'warning', interval '3 hours', 1, '/feed', '1.1', 'ios');
select pg_temp.log('client', 'load_failed', 'warning', interval '4 hours', 1, '/feed', '1.0', 'android');
select is((select array_agg(concat_ws('|', e ->> 'severity', e ->> 'app_version', e ->> 'platform')) from jsonb_array_elements(pg_temp.errors(:'m') -> 'errors') e),
  array['warning|1.0|ios', 'critical|1.0|ios', 'warning|1.1|ios', 'warning|1.0|android'], '嚴重程度、版本、平台不同的分開列，最近的在前');
select is(jsonb_array_length(pg_temp.errors(:'m', 7, true) -> 'errors'), 1, '只看嚴重的');
select pg_temp.log('edge_function', 'old_error', 'critical', interval '8 days');
select pg_temp.log('edge_function', 'older_error', 'critical', interval '31 days');
select is(jsonb_array_length(pg_temp.errors(:'m') -> 'errors'), 4, '7 天前的不列');
select is(jsonb_array_length(pg_temp.errors(:'m', 30) -> 'errors'), 5, '30 天看得到 8 天前的，看不到 31 天前的');
select pg_temp.log('client', 'many', 'warning', make_interval(mins => n), 1, 'p' || n) from generate_series(1, 105) n;
select is(jsonb_array_length(pg_temp.errors(:'m') -> 'errors'), 100, '最多 100 列');

-- 總覽的待處理
select is(pg_temp.overview(:'m', 'seasonal_draft'), 'null'::jsonb, '沒有草稿');
select date_trunc('month', now() at time zone 'Asia/Taipei')::date as this_month \gset
insert into public.seasonal_cards (year, month, status, source, title, body)
  select extract(year from d)::int, extract(month from d)::int, 'draft', 'ai', '標題', '短文'
  from (select :'this_month'::date + make_interval(months => n) as d from generate_series(1, 2) n) x;
select is(pg_temp.overview(:'m', 'seasonal_draft') ->> 'publish_on', to_char(:'this_month'::date + interval '1 month', 'YYYY-MM-DD'), '下個月的草稿，寫哪一天發佈');
insert into public.seasonal_cards (year, month, status, source, title, body)
  values (extract(year from :'this_month'::date)::int, extract(month from :'this_month'::date)::int, 'draft', 'ai', '標題', '短文');
select is(pg_temp.overview(:'m', 'seasonal_draft') ->> 'publish_on', :'this_month', '這個月的還沒發佈，取最早一張');
update public.seasonal_cards set status = 'published', published_at = now() where make_date(year, month, 1) = :'this_month';
select is(pg_temp.overview(:'m', 'seasonal_draft') ->> 'publish_on', to_char(:'this_month'::date + interval '1 month', 'YYYY-MM-DD'), '發佈了就輪到下一張');
update public.seasonal_cards set edited_at = now() where make_date(year, month, 1) = :'this_month'::date + interval '1 month';
select is(pg_temp.overview(:'m', 'seasonal_draft'), 'null'::jsonb, '改過的不列，兩個月後的也不列');

insert into public.unmatched_dish_names (name_key, name, suggested_name, user_count, cook_count, last_seen_at, review_status) values
  ('甲', '甲', null, 2, 2, now(), 'new'), ('乙', '乙', '通用乙', 1, 1, now(), 'new'),
  ('丙', '丙', null, 1, 1, now(), 'new'), ('丁', '丁', null, 3, 3, now(), 'seen');
select is(pg_temp.overview(:'m', 'unmatched_new'), '2'::jsonb, '待審的菜名：只有一個人寫過又沒有通用菜名的不算，看過的不算');
select is(pg_temp.overview(:'m', 'unmatched_new')::int, jsonb_array_length(public.admin_list_unmatched_dishes(:'m', 'new')), '和清單的筆數一樣');
select ok(public.admin_get_overview(:'m')::text !~ 'user_count|通用乙', '不回人數與菜名');

insert into public.ai_usage_alerts (user_id, kind, dedupe_key) values (:'v', 'rate_limited', 'a'), (:'w', 'rate_limited', 'b');
select is(pg_temp.overview(:'m', 'open_ai_alerts'), '2'::jsonb, '待處理的 AI 異常');
update public.ai_usage_alerts set resolved_at = now(), resolved_by = :'m', resolution = 'ok' where user_id = :'v';
select is(pg_temp.overview(:'m', 'open_ai_alerts'), '1'::jsonb, '處理過的不算');

-- 容量的上限；前一版後台讀的欄位還在
update public.app_config set max_users = 42;
select is(pg_temp.overview(:'m', 'max_users'), '42'::jsonb, '人數上限');
select is((select array[(o ->> 'storage_limit_bytes')::bigint, (o ->> 'database_limit_bytes')::bigint] from public.admin_get_overview(:'m') o),
  array[1073741824, 524288000]::bigint[], '照片 1 GB、資料庫 500 MB');
select ok(public.admin_get_overview(:'m') ?& array['registered_users', 'active_users_30d', 'pending_invites', 'new_feedback', 'ai_spent_usd', 'ai_budget_usd',
  'storage_bytes', 'database_bytes', 'errors_7d', 'critical_errors_7d', 'health_problems'], '原本的欄位都在');

select * from finish();
rollback;
