-- 出事時推播給管理員（2-81）：每一種狀況的判斷、資料一致性、通知只給啟用中的系統管理員、通知的格式、權限。
-- 時間用直接寫錯誤紀錄模擬；先清掉本機原本的紀錄，結果才固定。
begin;
select plan(46);

delete from public.error_logs;
delete from cron.job_run_details;
-- 12 月會看有沒有明年的辦公日曆（108_calendar_days 測）：這裡先放一天，結果才不隨月份變
delete from public.calendar_days;
insert into public.calendar_days (date, lunar_month, lunar_day, lunar_leap, day_off)
  values (make_date(extract(year from now() at time zone 'Asia/Taipei')::int + 1, 1, 1), 1, 1, false, true);
-- 本機的種子資料也有管理員：先停用，只看這裡建的人
update public.user_profiles set status = 'suspended' where role = 'system_admin';

select tests.create_user('admin@zhusha.test') as admin \gset
select tests.create_user('admin2@zhusha.test') as admin2 \gset
select tests.create_user('alice@zhusha.test') as alice \gset
update public.user_profiles set role = 'system_admin' where user_id in (:'admin', :'admin2');
update public.user_profiles set status = 'suspended' where user_id = :'admin2';

-- 寫一筆錯誤紀錄（p_ago＝多久以前）
create function pg_temp.log(p_source text, p_kind text, p_severity text, p_ago interval, p_count int default 1, p_location text default 'x')
returns void language sql as $$
  insert into public.error_logs (source, kind, location, severity, count, first_at, last_at)
  values (p_source, p_kind, p_location, p_severity, p_count, now() - p_ago, now() - p_ago);
$$;
create function pg_temp.problems() returns text[] language sql as $$ select private.health_problems() $$;

-- 每天的維護有排程：先記一筆成功，其他項目才看得清楚
select pg_temp.log('cron', 'daily_maintenance_ok', 'info', interval '5 hours');

-- 沒狀況
select is(pg_temp.problems(), '{}'::text[], '沒有狀況是空的');
select is((select count(*) from jsonb_each_text(private.data_invariants()) x where x.value::int <> 0), 0::bigint, '資料一致性全是 0');
select is((select count(*) from jsonb_object_keys(private.data_invariants())), 7::bigint, '資料一致性有 7 項');

-- 每天的維護
delete from public.error_logs where kind = 'daily_maintenance_ok';
select pg_temp.log('cron', 'daily_maintenance_ok', 'info', interval '27 hours');
select is(pg_temp.problems(), '{maintenance_missing}'::text[], '維護超過 26 小時沒成功');
select pg_temp.log('cron', 'daily_maintenance_ok', 'info', interval '1 hour');
select is(pg_temp.problems(), '{}'::text[], '有新的成功紀錄就好了');

-- 排程失敗：error_logs 裡排程的 critical，或 pg_cron 的執行紀錄
select pg_temp.log('cron', 'orphan_sweep_failed', 'critical', interval '3 hours');
select is(pg_temp.problems(), '{cron_failed}'::text[], '排程的 critical 算排程失敗，不算新的嚴重錯誤');
delete from public.error_logs where kind = 'orphan_sweep_failed';
select pg_temp.log('cron', 'orphan_sweep_failed', 'critical', interval '25 hours');
select is(pg_temp.problems(), '{}'::text[], '超過 24 小時的不算');
insert into cron.job_run_details (jobid, runid, job_pid, database, username, command, status, return_message, start_time, end_time)
  values (1, 999999, 1, 'postgres', 'postgres', 'select 1', 'failed', 'boom', now() - interval '2 hours', now() - interval '2 hours');
select is(pg_temp.problems(), '{cron_failed}'::text[], 'pg_cron 執行失敗');
delete from cron.job_run_details;

-- 新的嚴重錯誤
select pg_temp.log('client', 'boot_load_recovered', 'critical', interval '10 days', 3);
select pg_temp.log('client', 'boot_load_recovered', 'critical', interval '2 hours', 5);
select is(pg_temp.problems(), '{}'::text[], '前 30 天出現過的種類不算新的，也還不到變多');
select pg_temp.log('client', 'module_load_failed', 'critical', interval '1 hour');
select is(pg_temp.problems(), '{new_critical}'::text[], '前 30 天沒出現過的 critical 種類');
select pg_temp.log('client', 'unhandled_error', 'warning', interval '1 hour');
select is(pg_temp.problems(), '{new_critical}'::text[], 'warning 不算');
delete from public.error_logs where kind in ('module_load_failed', 'unhandled_error');

-- 嚴重錯誤變多：至少 30 筆，而且是前 7 天每天平均的 3 倍
select pg_temp.log('client', 'boot_load_recovered', 'critical', interval '3 hours', 25);
select is(pg_temp.problems(), '{errors_spike}'::text[], '24 小時 30 筆（5＋25），前 7 天沒有');
select pg_temp.log('client', 'boot_load_recovered', 'critical', interval '3 days', 80);
select is(pg_temp.problems(), '{}'::text[], '前 7 天平均一天 11.4 筆時，30 筆不到 3 倍不算');
select pg_temp.log('client', 'boot_load_recovered', 'critical', interval '1 hour', 5);
select is(pg_temp.problems(), '{errors_spike}'::text[], '35 筆、超過前 7 天平均的 3 倍就算');
delete from public.error_logs where kind = 'boot_load_recovered';

-- 每週的喚醒、Mac 上的備份：從來沒有回報過的環境不算
select pg_temp.log('cron', 'weekly_wake_ok', 'info', interval '9 days');
select is(pg_temp.problems(), '{weekly_missing}'::text[], '每週的喚醒超過 8 天');
select pg_temp.log('cron', 'weekly_wake_ok', 'info', interval '6 days');
select pg_temp.log('backup', 'backup_ok', 'info', interval '3 days');
select is(pg_temp.problems(), '{backup_stale}'::text[], '備份超過 2 天沒成功');
select pg_temp.log('backup', 'backup_ok', 'info', interval '20 hours');
select is(pg_temp.problems(), '{}'::text[], '有新的備份紀錄就好了');

-- 資料對不上：直接改動態，讓它和紀錄不一樣
insert into public.versions (id, user_id, venue_user_id) values (private.uuid_v7(), :'alice', :'alice') returning id as ver \gset
insert into public.cooks (id, user_id, version_id, title, cooked_on, status, published_at)
  values (private.uuid_v7(), :'alice', :'ver', '紅燒肉', current_date, 'published', now()) returning id as cook \gset
select is(pg_temp.problems(), '{}'::text[], '正常發佈的紀錄沒問題');
update public.posts set visibility = 'private' where id = :'cook';
select is((private.data_invariants()->>'cook_post_mismatch')::int, 1, '動態和紀錄對不上');
select is(pg_temp.problems(), '{data_mismatch}'::text[], '資料一致性不是 0 就算');
update public.posts set visibility = 'friends' where id = :'cook';
delete from public.posts where id = :'cook';
select is((private.data_invariants()->>'cook_without_post')::int, 1, '已發佈的紀錄沒有動態');
insert into public.posts (id, kind, author_id, venue_user_id, visibility, published_at)
  select c.id, 'cook', c.user_id, c.user_id, c.visibility, c.published_at from public.cooks c where c.id = :'cook';
select is(pg_temp.problems(), '{}'::text[], '補回來就好了');

-- 每天的檢查：沒狀況不通知
select private.run_health_check();
select is((select count(*) from public.notifications where type = 'system_alert'), 0::bigint, '沒狀況不通知');
select is((select count(*) from public.error_logs where kind = 'health_ok'), 1::bigint, '記一筆沒狀況');

-- 有狀況：只給啟用中的系統管理員
select pg_temp.log('cron', 'orphan_sweep_failed', 'critical', interval '1 hour');
delete from public.error_logs where kind = 'backup_ok';
select pg_temp.log('backup', 'backup_ok', 'info', interval '50 hours');
select private.run_health_check();
select results_eq(
  $$ select user_id, item_count, alert_codes, actor_count from public.notifications where type = 'system_alert' $$,
  format($$ values (%L::uuid, 2, '{cron_failed,backup_stale}'::text[], 0) $$, :'admin'),
  '通知啟用中的系統管理員，記幾件、哪幾件（停用的管理員、一般使用者不通知）'
);
select is((select location from public.error_logs where kind = 'health_alert'), 'cron_failed,backup_stale', '記一筆有哪些狀況');

-- 推播的資料帶 alert_codes
insert into public.push_subscriptions (user_id, endpoint, p256dh, auth_secret, platform)
  values (:'admin', 'https://push.example.com/admin', repeat('a', 80), repeat('b', 22), 'ios');
select is(
  public.push_prepare((select id from public.notifications where type = 'system_alert'))->'alert_codes',
  '["cron_failed", "backup_stale"]'::jsonb,
  '推播的資料帶哪幾件'
);

-- 後台總覽也列出現在的狀況
select is(public.admin_get_overview(:'admin')->'health_problems', '["cron_failed", "backup_stale"]'::jsonb, '後台總覽列出現在的狀況');

-- 通知的格式
select throws_ok(
  format($$insert into public.notifications (user_id, type, actor_ids, actor_count) values (%L, 'system_alert', '{}', 0)$$, :'admin'),
  '23514', null, 'system_alert 一定要有 alert_codes');
select throws_ok(
  format($$insert into public.notifications (user_id, type, actor_ids, actor_count, alert_codes) values (%L, 'friend_request', '{}', 0, '{cron_failed}')$$, :'admin'),
  '23514', null, '其他類型不能有 alert_codes');
select throws_ok(
  format($$insert into public.notifications (user_id, type, actor_ids, actor_count, alert_codes) values (%L, 'system_alert', '{}', 0, '{hello}')$$, :'admin'),
  '23514', null, '不在清單裡的代碼不行');

-- 看過錯誤紀錄之後（20261225001100）
delete from public.error_logs where source in ('client', 'cron') and severity = 'critical';
select pg_temp.log('client', 'module_load_failed', 'critical', interval '3 hours', 40);
select pg_temp.log('cron', 'orphan_sweep_failed', 'critical', interval '3 hours');
select is(pg_temp.problems(), '{errors_spike,new_critical,cron_failed,backup_stale}'::text[], '看過之前');
select is(
  public.admin_mark_errors_seen(:'admin')->'health_problems',
  '["errors_spike", "new_critical", "cron_failed", "backup_stale"]'::jsonb,
  '回傳記下之前的狀況');
select is(pg_temp.problems(), '{backup_stale}'::text[], '嚴重錯誤的狀況消失；備份過期看目前狀態，不受影響');
select set_eq(
  $$ select jsonb_array_elements_text(detail->'problems') from public.admin_audit_logs where action = 'errors.seen' $$,
  array['errors_spike', 'new_critical', 'cron_failed'],
  '讓狀況消失時寫操作紀錄');
select public.admin_mark_errors_seen(:'admin');
select is((select count(*) from public.admin_audit_logs where action = 'errors.seen'), 1::bigint, '沒有東西消失就不記');

-- 之後的錯誤：時間往回撥，讓「看過」落在兩筆中間
update public.app_config c set errors_seen_at = now() - interval '2 hours' where c.id;
select pg_temp.log('client', 'module_load_failed', 'critical', interval '1 hour', 40);
select is(pg_temp.problems(), '{errors_spike,backup_stale}'::text[], '同一波的種類不再算新的；看過之後又累積到門檻算變多');
delete from public.error_logs where kind = 'module_load_failed' and first_at > now() - interval '2 hours';
select pg_temp.log('client', 'unhandled_error', 'critical', interval '1 hour');
select is(pg_temp.problems(), '{new_critical,backup_stale}'::text[], '看過之後出現別種新的嚴重錯誤');
delete from public.error_logs where kind = 'unhandled_error';
select pg_temp.log('cron', 'orphan_sweep_failed', 'critical', interval '1 hour');
select is(pg_temp.problems(), '{cron_failed,backup_stale}'::text[], '看過之後排程又失敗');

select throws_ok(format($$select public.admin_mark_errors_seen(%L)$$, :'alice'), '42501', 'forbidden', '不是管理員不行');
select ok(not has_function_privilege('authenticated', 'public.admin_mark_errors_seen(uuid)', 'execute'), 'App 不能直接呼叫');
select ok(has_function_privilege('service_role', 'public.admin_mark_errors_seen(uuid)', 'execute'), '後台的函式可以呼叫');

-- 權限：都只在資料庫裡用
select ok(not has_function_privilege('authenticated', 'private.run_health_check()', 'execute'), 'App 不能觸發檢查');
select ok(not has_function_privilege('authenticated', 'private.health_problems()', 'execute'), 'App 不能看狀況');
select ok(not has_function_privilege('authenticated', 'private.data_invariants()', 'execute'), 'App 不能看資料一致性');
select is((select schedule from cron.job where jobname = 'daily-health-check'), '0 0 * * *', '每天 UTC 0 點（台灣早上 8 點）檢查');

select * from finish();
rollback;
