-- 2-88 效能監控（14 第三節 3、16 第三與六節）：載入與操作的速度。
-- 和產品事件分開放：每筆只有指標、數值與環境，不記網址、內容、使用者 ID、分析 ID。
-- 兩張表都沒有 RLS 政策、也不授權給 API 角色：只有 track 函式（經 track_perf）寫、後台（經 admin_get_perf）讀匯總。

---------------------------------------------------------------------------
-- 一、抽樣比例：1 是全收，0.1 是十筆收一筆
---------------------------------------------------------------------------
alter table public.app_config
  add column perf_sample_rate numeric(4,3) not null default 1 check (perf_sample_rate between 0 and 1);

---------------------------------------------------------------------------
-- 二、評等的門檻只寫在這裡（毫秒；cls 類沒有單位）。前兩個數字：好的上限、需改善的上限
---------------------------------------------------------------------------
create function private.perf_rating(p_metric text, p_value double precision)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when p_value <= t.good then 'good' when p_value <= t.fair then 'fair' else 'poor' end
  from (values
    ('app_ready', 2500, 4000), ('nav', 1000, 2500),
    ('lcp', 2500, 4000), ('inp', 200, 500), ('cls', 0.1, 0.25), ('fcp', 1800, 3000), ('ttfb', 800, 1800),
    ('screen_inp', 200, 500), ('screen_cls', 0.1, 0.25)
  ) t (metric, good, fair)
  where t.metric = p_metric
$$;
revoke execute on function private.perf_rating(text, double precision) from public, anon, authenticated, service_role;

---------------------------------------------------------------------------
-- 三、原始資料（留 90 天）與每天的匯總（長期保留）
---------------------------------------------------------------------------
create table public.perf_samples (
  -- 手機產生、一筆量測一個：inp、cls 這類到離開才定案的指標，之後用同一個 ID 更新成最後的值
  id uuid primary key,
  metric text not null check (metric in ('app_ready', 'nav', 'lcp', 'inp', 'cls', 'fcp', 'ttfb', 'screen_inp', 'screen_cls')),
  value double precision not null check (value >= 0 and value <= 600000),
  rating text not null check (rating in ('good', 'fair', 'poor')),
  screen text not null check (screen ~ '^[a-z_]{1,32}$'),
  source text not null check (source in ('cold', 'nav', 'foreground', 'bfcache')),
  -- 只有 app_ready 與 nav 有：等資料、畫畫面（毫秒），資料是不是已經在快取
  wait_ms integer check (wait_ms between 0 and 600000),
  paint_ms integer check (paint_ms between 0 and 600000),
  cached boolean,
  app_version text not null check (char_length(app_version) between 1 and 32),
  build_id text not null default '' check (build_id ~ '^[0-9a-f]{0,40}$'),
  platform text not null check (platform in ('ios', 'android', 'desktop')),
  installed boolean not null,
  network text check (network in ('slow-2g', '2g', '3g', '4g')),
  created_at timestamptz not null default now(),
  check ((metric in ('app_ready', 'nav')) = (wait_ms is not null and paint_ms is not null and cached is not null))
);
alter table public.perf_samples enable row level security;
revoke all on public.perf_samples from public, anon, authenticated, service_role;
create index perf_samples_created_at on public.perf_samples (created_at);

create table public.perf_daily (
  day date not null, -- 台灣日曆
  build_id text not null,
  screen text not null,
  platform text not null,
  metric text not null,
  sample_count integer not null check (sample_count >= 1),
  p50 double precision not null,
  p75 double precision not null,
  p95 double precision not null,
  primary key (day, build_id, screen, platform, metric)
);
alter table public.perf_daily enable row level security;
revoke all on public.perf_daily from public, anon, authenticated, service_role;

---------------------------------------------------------------------------
-- 四、寫入：只有 track 函式（服務權限）呼叫。「不參與使用統計」開著就整批不記。
-- p_user_id 只用來看這個開關，不寫進表裡。回傳寫進幾筆
---------------------------------------------------------------------------
create function public.track_perf(
  p_user_id uuid,
  p_app_version text,
  p_build_id text,
  p_platform text,
  p_installed boolean,
  p_samples jsonb
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rate numeric;
  v_count integer;
begin
  if not exists (
    select 1 from public.user_settings s where s.user_id = p_user_id and not coalesce(s.analytics_opt_out, false)
  ) then
    return 0;
  end if;
  if jsonb_typeof(p_samples) <> 'array' or jsonb_array_length(p_samples) > 50 then
    raise exception '量測資料格式不對' using errcode = '22023';
  end if;
  select c.perf_sample_rate into v_rate from public.app_config c;

  -- 抽樣看 ID 的雜湊，不擲骰子：同一筆量測之後更新時，收不收的結果一樣
  insert into public.perf_samples as p
      (id, metric, value, rating, screen, source, wait_ms, paint_ms, cached, app_version, build_id, platform, installed, network)
    select distinct on (x.id)
           x.id, x.metric, x.value, private.perf_rating(x.metric, x.value), x.screen, x.source, x."waitMs", x."paintMs", x.cached,
           p_app_version, coalesce(p_build_id, ''), p_platform, p_installed, x.network
    from rows from (jsonb_to_recordset(p_samples) as (
           id uuid, metric text, value double precision, screen text, source text,
           "waitMs" integer, "paintMs" integer, cached boolean, network text)) with ordinality
         as x (id, metric, value, screen, source, "waitMs", "paintMs", cached, network, n)
    where (abs(hashtextextended(x.id::text, 0) % 1000) < v_rate * 1000)
    order by x.id, x.n desc
  on conflict (id) do update
    set value = excluded.value, rating = excluded.rating, screen = excluded.screen
    where p.metric = excluded.metric;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke execute on function public.track_perf(uuid, text, text, text, boolean, jsonb) from public, anon, authenticated;
grant execute on function public.track_perf(uuid, text, text, text, boolean, jsonb) to service_role;

---------------------------------------------------------------------------
-- 五、每日維護：匯總已經過完的日子、清掉 90 天前的原始資料
---------------------------------------------------------------------------
-- 最近 3 天重算（inp、cls 隔天還可能更新）；維護停了幾天，就從匯總到的那一天接著算
create function private.rollup_perf_daily()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Asia/Taipei')::date;
  v_from date;
begin
  v_from := least(v_today - 3, coalesce((select max(d.day) from public.perf_daily d), date '2026-12-01'));
  insert into public.perf_daily as d (day, build_id, screen, platform, metric, sample_count, p50, p75, p95)
    select (s.created_at at time zone 'Asia/Taipei')::date, s.build_id, s.screen, s.platform, s.metric, count(*),
           percentile_cont(0.5) within group (order by s.value),
           percentile_cont(0.75) within group (order by s.value),
           percentile_cont(0.95) within group (order by s.value)
    from public.perf_samples s
    where s.created_at >= v_from::timestamp at time zone 'Asia/Taipei'
      and s.created_at < v_today::timestamp at time zone 'Asia/Taipei'
    group by 1, 2, 3, 4, 5
  on conflict (day, build_id, screen, platform, metric) do update
    set sample_count = excluded.sample_count, p50 = excluded.p50, p75 = excluded.p75, p95 = excluded.p95;
end;
$$;
revoke execute on function private.rollup_perf_daily() from public, anon, authenticated, service_role;

-- 只刪已經匯總過的日子
create function private.purge_old_perf_samples()
returns void
language sql
security definer
set search_path = ''
as $$
  delete from public.perf_samples s
  where s.created_at < now() - interval '90 days'
    and (s.created_at at time zone 'Asia/Taipei')::date <= (select max(d.day) from public.perf_daily d);
$$;
revoke execute on function private.purge_old_perf_samples() from public, anon, authenticated, service_role;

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
  -- 想做先處理：到期被刪掉之後，它參考的紀錄才可能真正刪除；匯總一定在刪除原始資料之前（產品事件、效能）
  foreach v_step in array array[
    'purge_old_error_logs', 'purge_old_ai_usage', 'purge_old_notifications',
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

---------------------------------------------------------------------------
-- 六、後台：只回匯總，不回單筆。百分位數不能再平均，所以一律從原始資料算
---------------------------------------------------------------------------
-- summary：各指標；versions：依 build（新的在前，最多 20 個）；screens：依畫面
create function public.admin_get_perf(
  p_admin uuid,
  p_days integer default 7,
  p_platform text default null,
  p_installed boolean default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.assert_admin(p_admin);
  if p_days is null or p_days not in (7, 30) or p_platform not in ('ios', 'android', 'desktop') then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  return (
    with s as materialized (
      select * from public.perf_samples p
      where p.created_at >= now() - make_interval(days => p_days)
        and (p_platform is null or p.platform = p_platform)
        and (p_installed is null or p.installed = p_installed)
    ), by_metric as (
      select grouping(s.build_id) as no_build, grouping(s.screen) as no_screen, s.build_id, s.screen, s.metric,
             count(*) as n,
             percentile_cont(0.75) within group (order by s.value) as p75,
             percentile_cont(0.75) within group (order by s.wait_ms) as wait_p75,
             percentile_cont(0.75) within group (order by s.paint_ms) as paint_p75,
             count(*) filter (where s.cached) as cached_count
      from s
      group by grouping sets ((s.metric), (s.build_id, s.metric), (s.screen, s.metric))
    ), cells as (
      select b.no_build, b.no_screen, b.build_id, b.screen, sum(b.n) as n,
             jsonb_object_agg(b.metric, jsonb_strip_nulls(jsonb_build_object(
               'p75', b.p75, 'count', b.n, 'rating', private.perf_rating(b.metric, b.p75),
               'wait_p75', b.wait_p75, 'paint_p75', b.paint_p75,
               'cached_count', case when b.metric in ('app_ready', 'nav') then b.cached_count end
             ))) as metrics
      from by_metric b
      group by 1, 2, 3, 4
    ), versions as (
      select c.build_id, c.n, c.metrics, f.first_at
      from cells c
      join (select p.build_id, min(p.created_at) as first_at from public.perf_samples p group by 1) f on f.build_id = c.build_id
      where c.no_build = 0
      order by f.first_at desc
      limit 20
    )
    select jsonb_build_object(
      'summary', coalesce((select c.metrics from cells c where c.no_build = 1 and c.no_screen = 1), '{}'::jsonb),
      'versions', coalesce((
        select jsonb_agg(jsonb_build_object('build_id', v.build_id, 'first_at', v.first_at, 'count', v.n, 'metrics', v.metrics)
                         order by v.first_at desc) from versions v), '[]'::jsonb),
      'screens', coalesce((
        select jsonb_agg(jsonb_build_object('screen', c.screen, 'count', c.n, 'metrics', c.metrics) order by c.screen)
        from cells c where c.no_screen = 0), '[]'::jsonb)
    )
  );
end;
$$;
revoke execute on function public.admin_get_perf(uuid, integer, text, boolean) from public, anon, authenticated;
grant execute on function public.admin_get_perf(uuid, integer, text, boolean) to service_role;
