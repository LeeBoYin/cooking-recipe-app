-- pg_cron 每次執行都會留一筆 cron.job_run_details，不會自己清掉（每分鐘的排程一天約 2,900 筆）。
-- 每日維護刪掉 7 天前的執行紀錄，表的大小就停在幾 MB。
create function private.purge_old_cron_runs()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  delete from cron.job_run_details where end_time < now() - interval '7 days';
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke execute on function private.purge_old_cron_runs() from public, anon, authenticated, service_role;

create or replace function private.run_daily_maintenance()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_step text;
  v_failed boolean := false;
begin
  -- 想做先處理：到期被刪掉之後，它參考的紀錄才可能真正刪除；匯總產品事件一定在刪除事件之前
  foreach v_step in array array[
    'purge_old_error_logs', 'purge_old_ai_usage', 'purge_old_notifications',
    'purge_deleted_wish_collections', 'purge_deleted_wishes', 'purge_deleted_cooks', 'purge_unclaimed_accounts',
    'refresh_unmatched_dish_names', 'rollup_recent_product_metrics', 'purge_old_product_events',
    'purge_old_cron_runs'
  ] loop
    begin
      execute format('select private.%I()', v_step);
    exception when others then
      v_failed := true;
      perform private.log_error('cron', 'daily_maintenance_failed', v_step, 'critical');
    end;
  end loop;

  if not v_failed then
    perform private.log_error('cron', 'daily_maintenance_ok', 'daily_maintenance', 'info');
  end if;
end;
$$;
