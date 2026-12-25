-- 打開後台的錯誤紀錄就算看過：之前的嚴重錯誤不再算成「現在的狀況」（02 N〈錯誤紀錄〉、16 第九節）。
-- 只加欄位與函式，前一版的後台照常可用。

alter table public.app_config add column errors_seen_at timestamptz;

create or replace function private.health_problems() returns text[]
    language plpgsql stable security definer
    set search_path = ''
    as $$
declare
  v_problems text[] := '{}';
  v_recent bigint;
  v_before bigint;
  v_seen timestamptz;
begin
  -- 管理員最後一次看錯誤紀錄的時間（所有管理員共用）
  select coalesce(c.errors_seen_at, '-infinity') into v_seen from public.app_config c;

  -- critical 突然變多（排程的另外算）：看過之後重新累積
  select coalesce(sum(e.count), 0) into v_recent from public.error_logs e
   where e.severity = 'critical' and e.source <> 'cron'
     and e.first_at > now() - interval '24 hours' and e.first_at > v_seen;
  select coalesce(sum(e.count), 0) into v_before from public.error_logs e
   where e.severity = 'critical' and e.source <> 'cron'
     and e.first_at > now() - interval '8 days' and e.first_at <= now() - interval '24 hours';
  if v_recent >= greatest(30, 3 * v_before / 7.0) then
    v_problems := v_problems || 'errors_spike'::text;
  end if;

  -- 沒見過的 critical：這一波第一次出現時已經看過的，同一波再發生也不算
  if exists (
    select 1 from public.error_logs e
    where e.severity = 'critical' and e.source <> 'cron' and e.first_at > now() - interval '24 hours'
      and not exists (
        select 1 from public.error_logs o
        where o.severity = 'critical' and o.source = e.source and o.kind = e.kind
          and o.first_at > now() - interval '31 days' and o.first_at <= now() - interval '24 hours')
    group by e.source, e.kind
    having min(e.first_at) > v_seen
  ) then
    v_problems := v_problems || 'new_critical'::text;
  end if;

  -- 排程失敗。pg_cron 的執行紀錄不在錯誤紀錄頁上，看過也照算
  if exists (select 1 from cron.job_run_details d
              where d.status = 'failed' and d.start_time > now() - interval '24 hours')
     or exists (select 1 from public.error_logs e
                 where e.source = 'cron' and e.severity = 'critical'
                   and e.last_at > now() - interval '24 hours' and e.last_at > v_seen) then
    v_problems := v_problems || 'cron_failed'::text;
  end if;

  -- 每日維護、每週喚醒、Mac 上的備份太久沒成功
  select v_problems || coalesce(array_agg(case r.id
      when 'maintenance' then 'maintenance_missing' when 'weekly' then 'weekly_missing' else 'backup_stale' end
    order by r.ord), '{}') into v_problems
  from private.scheduled_runs() r where r.stale;

  -- 資料一致性
  if exists (select 1 from jsonb_each_text(private.data_invariants()) x where x.value::bigint > 0) then
    v_problems := v_problems || 'data_mismatch'::text;
  end if;

  -- 12 月了還沒有明年的辦公日曆
  if private.calendar_missing() then
    v_problems := v_problems || 'calendar_missing'::text;
  end if;

  return v_problems;
end;
$$;

-- 回傳記下時間「之前」的狀況，錯誤紀錄頁這一次照樣列出來。
-- 打開頁面很頻繁：只有真的讓狀況消失時才寫操作紀錄
create function public.admin_mark_errors_seen(p_admin uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_before text[];
  v_cleared text[];
begin
  perform private.assert_admin(p_admin);
  v_before := private.health_problems();
  update public.app_config c set errors_seen_at = now() where c.id;
  v_cleared := array(select unnest(v_before) except select unnest(private.health_problems()));
  if cardinality(v_cleared) > 0 then
    perform private.audit_admin(p_admin, 'errors.seen', null, null, jsonb_build_object('problems', v_cleared));
  end if;
  return jsonb_build_object('health_problems', v_before);
end;
$$;

revoke execute on function public.admin_mark_errors_seen(uuid) from public, anon, authenticated;
grant execute on function public.admin_mark_errors_seen(uuid) to service_role;
