-- 草稿 30 天沒修改就自動刪除（2-115，02 A〈草稿的期限〉）。
--
-- * app_config 加兩個欄位：保留天數、「這個時間之前不刪」。後者在功能上線時設成 14 天後，
--   已經放很久的舊草稿也有時間處理。只加欄位、有預設值，舊版 App 不受影響。
-- * draft_expiry()：草稿列表用它算哪一天之後會刪。
-- * 每日維護加 private.purge_stale_drafts。刪法和 discard_draft 相同，照片檔留給每週的孤兒照片檔掃描。

alter table public.app_config
  add column draft_retention_days integer not null default 30 check (draft_retention_days >= 1),
  add column draft_expiry_not_before timestamptz not null default now() + interval '14 days';

create function public.draft_expiry()
returns table (draft_retention_days integer, draft_expiry_not_before timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select a.draft_retention_days, a.draft_expiry_not_before from public.app_config a;
$$;

revoke all on function public.draft_expiry() from public, anon;
grant execute on function public.draft_expiry() to authenticated;

-- 一筆一筆鎖住再確認還是草稿、updated_at 還是舊的才刪。
-- 剛好有人在存、發佈或丟棄的（那邊鎖著這一列）就跳過，隔天再看。
create function private.purge_stale_drafts()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_days integer;
  v_not_before timestamptz;
  v_cutoff timestamptz;
  v_id uuid;
  v_cook public.cooks;
  v_count integer := 0;
begin
  select a.draft_retention_days, a.draft_expiry_not_before into v_days, v_not_before from public.app_config a;
  if now() < v_not_before then
    return 0;
  end if;
  v_cutoff := now() - make_interval(days => v_days);

  for v_id in
    select c.id from public.cooks c where c.status = 'draft' and c.updated_at <= v_cutoff
  loop
    select * into v_cook from public.cooks c
      where c.id = v_id and c.status = 'draft' and c.updated_at <= v_cutoff
      for update skip locked;
    continue when not found;
    delete from public.cooks c where c.id = v_cook.id;
    if v_cook.version_id is not null then
      perform private.drop_version_if_empty(v_cook.version_id);
    end if;
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

revoke all on function private.purge_stale_drafts() from public, anon, authenticated;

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
  -- 草稿與想做先處理：它們刪掉之後，參考的紀錄才可能真正刪除；匯總一定在刪除原始資料之前（產品事件、效能）
  foreach v_step in array array[
    'purge_old_error_logs', 'purge_old_ai_usage', 'purge_old_notifications',
    'purge_stale_drafts',
    'purge_deleted_wish_collections', 'purge_deleted_wishes', 'purge_deleted_cooks', 'purge_unclaimed_accounts',
    'refresh_unmatched_dish_names', 'rollup_recent_product_metrics', 'purge_old_product_events',
    'rollup_perf_daily', 'purge_old_perf_samples',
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
