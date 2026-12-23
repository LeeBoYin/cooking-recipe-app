-- 時節卡：每年的日曆（2-117；05 CalendarDay、16 第三、六、九節）
-- calendar_days 由背景任務 seasonal_calendar 每月整年覆寫；App 讀不到，之後只經 seasonal_card_page 讀一個月。

---------------------------------------------------------------------------
-- 1. 每天的日曆
---------------------------------------------------------------------------
create table public.calendar_days (
  date date primary key,                       -- 台灣的日期
  solar_term text,                             -- 這天交節的節氣
  solar_term_at text check (solar_term_at ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),  -- 台灣時間
  lunar_month smallint not null check (lunar_month between 1 and 12),
  lunar_day smallint not null check (lunar_day between 1 and 30),
  lunar_leap boolean not null,                 -- 閏月
  day_off boolean,                             -- 政府機關放假；還沒公布的年份是空的
  note text check (char_length(note) <= 100),  -- 人事行政總處的備註：春節、補假…
  check ((solar_term is null) = (solar_term_at is null))
);
alter table public.calendar_days enable row level security;
revoke all on public.calendar_days from anon, authenticated;

---------------------------------------------------------------------------
-- 2. 寫入：給的每一年都要是完整的一年（整年覆寫）。
--    這次沒有放假資料的日子，保留原本的（資料集頁面拿掉舊年份時不要清掉）。
--    帶 p_job 時一併把任務標成完成。
---------------------------------------------------------------------------
create function public.save_calendar_days(p_days jsonb, p_job uuid default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_days is null or jsonb_typeof(p_days) <> 'array' or jsonb_array_length(p_days) = 0 then
    raise exception 'calendar_days_empty' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_to_recordset(p_days) as d (date date)
    group by extract(year from d.date)
    having count(distinct d.date) <> make_date(extract(year from d.date)::int, 12, 31) - make_date(extract(year from d.date)::int, 1, 1) + 1
        or count(*) <> count(distinct d.date)
  ) then
    raise exception 'calendar_year_incomplete' using errcode = '23514';
  end if;

  insert into public.calendar_days as c
    (date, solar_term, solar_term_at, lunar_month, lunar_day, lunar_leap, day_off, note)
  select d.date, d.solar_term, d.solar_term_at, d.lunar_month, d.lunar_day, d.lunar_leap, d.day_off, d.note
  from jsonb_to_recordset(p_days) as d (
    date date, solar_term text, solar_term_at text,
    lunar_month smallint, lunar_day smallint, lunar_leap boolean, day_off boolean, note text)
  on conflict (date) do update set
    solar_term = excluded.solar_term,
    solar_term_at = excluded.solar_term_at,
    lunar_month = excluded.lunar_month,
    lunar_day = excluded.lunar_day,
    lunar_leap = excluded.lunar_leap,
    day_off = coalesce(excluded.day_off, c.day_off),
    note = case when excluded.day_off is null then c.note else excluded.note end;

  update public.background_jobs
     set status = 'done', locked_at = null, last_error = null
   where id = p_job and kind = 'seasonal_calendar' and status = 'running';
end;
$$;
revoke execute on function public.save_calendar_days(jsonb, uuid) from public, anon, authenticated;
grant execute on function public.save_calendar_days(jsonb, uuid) to service_role;

---------------------------------------------------------------------------
-- 3. 排程：每月 2 日台灣時間 4:00（UTC 1 日 20:00）排一個任務
---------------------------------------------------------------------------
alter table public.background_jobs drop constraint background_jobs_kind_check;
alter table public.background_jobs
  add constraint background_jobs_kind_check
  check (kind in ('organize_cook', 'compare_versions', 'storage_cleanup', 'push', 'seasonal_calendar'));

create function private.enqueue_seasonal_calendar()
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.background_jobs (kind, dedupe_key)
  values ('seasonal_calendar', 'calendar')
  on conflict (kind, dedupe_key) where status in ('pending', 'running') do nothing;
$$;
revoke execute on function private.enqueue_seasonal_calendar() from public, anon, authenticated, service_role;

select cron.schedule('seasonal-calendar', '0 20 1 * *', $$select private.enqueue_seasonal_calendar()$$);

-- 上線時先抓一次，不用等到下個月
select private.enqueue_seasonal_calendar();

---------------------------------------------------------------------------
-- 4. 健康檢查：12 月（台灣時間）還沒有明年的辦公日曆就通知管理員
---------------------------------------------------------------------------
create function private.calendar_missing(p_now timestamptz default now())
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select extract(month from p_now at time zone 'Asia/Taipei') = 12
    and not exists (
      select 1 from public.calendar_days c
      where c.day_off is not null
        and extract(year from c.date) = extract(year from p_now at time zone 'Asia/Taipei') + 1);
$$;
revoke execute on function private.calendar_missing(timestamptz) from public, anon, authenticated, service_role;

alter table public.notifications drop constraint notifications_alert_codes_check;
alter table public.notifications add constraint notifications_alert_codes_check check (
  (type = 'system_alert') = (alert_codes is not null)
  and (alert_codes is null or (
    cardinality(alert_codes) between 1 and 10
    and alert_codes <@ array['errors_spike', 'new_critical', 'cron_failed', 'maintenance_missing',
                             'weekly_missing', 'backup_stale', 'data_mismatch', 'calendar_missing'])));

-- 和 2-81 的版本只差最後的 calendar_missing
create or replace function private.health_problems()
returns text[]
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_problems text[] := '{}';
  v_recent bigint;
  v_before bigint;
  v_last timestamptz;
begin
  -- critical 突然變多（排程的另外算）
  select coalesce(sum(e.count), 0) into v_recent from public.error_logs e
   where e.severity = 'critical' and e.source <> 'cron' and e.first_at > now() - interval '24 hours';
  select coalesce(sum(e.count), 0) into v_before from public.error_logs e
   where e.severity = 'critical' and e.source <> 'cron'
     and e.first_at > now() - interval '8 days' and e.first_at <= now() - interval '24 hours';
  if v_recent >= greatest(30, 3 * v_before / 7.0) then
    v_problems := v_problems || 'errors_spike'::text;
  end if;

  -- 沒見過的 critical
  if exists (
    select 1 from public.error_logs e
    where e.severity = 'critical' and e.source <> 'cron' and e.first_at > now() - interval '24 hours'
      and not exists (
        select 1 from public.error_logs o
        where o.severity = 'critical' and o.source = e.source and o.kind = e.kind
          and o.first_at > now() - interval '31 days' and o.first_at <= now() - interval '24 hours')
  ) then
    v_problems := v_problems || 'new_critical'::text;
  end if;

  -- 排程失敗
  if exists (select 1 from cron.job_run_details d
              where d.status = 'failed' and d.start_time > now() - interval '24 hours')
     or exists (select 1 from public.error_logs e
                 where e.source = 'cron' and e.severity = 'critical' and e.last_at > now() - interval '24 hours') then
    v_problems := v_problems || 'cron_failed'::text;
  end if;

  -- 每天的維護有排程卻沒成功
  if exists (select 1 from cron.job j where j.jobname = 'daily-maintenance' and j.active)
     and not exists (select 1 from public.error_logs e
                      where e.source = 'cron' and e.kind = 'daily_maintenance_ok'
                        and e.last_at > now() - interval '26 hours') then
    v_problems := v_problems || 'maintenance_missing'::text;
  end if;

  -- 每週的喚醒（GitHub Actions）
  select max(e.last_at) into v_last from public.error_logs e
   where e.source = 'cron' and e.kind = 'weekly_wake_ok';
  if v_last < now() - interval '8 days' then
    v_problems := v_problems || 'weekly_missing'::text;
  end if;

  -- Mac 上的每天備份
  select max(e.last_at) into v_last from public.error_logs e
   where e.source = 'backup' and e.kind = 'backup_ok';
  if v_last < now() - interval '2 days' then
    v_problems := v_problems || 'backup_stale'::text;
  end if;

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
