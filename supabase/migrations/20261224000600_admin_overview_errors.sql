-- 後台的總覽與錯誤紀錄（2-135；02 N〈總覽〉〈錯誤紀錄〉、16 第五節）。
-- 1. scheduled_runs：每日維護、每週喚醒、備份上次成功的時間與有沒有過期，健康檢查與錯誤紀錄頁共用
-- 2. admin_get_overview：多回待處理的項目與容量的上限。原本的欄位都留著，前一版後台還在讀
-- 3. admin_list_errors：最近的警告與嚴重錯誤，合併成一種一列，不回分析 ID

---------------------------------------------------------------------------
-- 1. 排程上次成功的時間
---------------------------------------------------------------------------
-- stale 是健康檢查的判斷：每日維護有排程卻 26 小時沒成功（從沒成功過也算）、
-- 每週喚醒超過 8 天、備份超過 2 天（後兩個從沒回報過不算，本機與測試專案沒有）
create function private.scheduled_runs()
returns table (ord integer, id text, last_ok_at timestamptz, stale boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select r.ord, r.id, l.last_ok_at,
    case r.id
      when 'maintenance' then exists (select 1 from cron.job j where j.jobname = 'daily-maintenance' and j.active)
        and coalesce(l.last_ok_at <= now() - r.max_age, true)
      else coalesce(l.last_ok_at < now() - r.max_age, false)
    end
  from (values
    (1, 'maintenance', 'cron', 'daily_maintenance_ok', interval '26 hours'),
    (2, 'weekly', 'cron', 'weekly_wake_ok', interval '8 days'),
    (3, 'backup', 'backup', 'backup_ok', interval '2 days')
  ) as r (ord, id, source, kind, max_age)
  cross join lateral (
    select max(e.last_at) as last_ok_at from public.error_logs e where e.source = r.source and e.kind = r.kind
  ) l
$$;

revoke execute on function private.scheduled_runs() from public, anon, authenticated;

create or replace function private.health_problems() RETURNS text[]
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_problems text[] := '{}';
  v_recent bigint;
  v_before bigint;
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

---------------------------------------------------------------------------
-- 2. 總覽
---------------------------------------------------------------------------
create or replace function public.admin_get_overview(p_admin uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_month date := date_trunc('month', now() at time zone 'Asia/Taipei')::date;
  v_budget jsonb := private.ai_budget_state(now());
begin
  perform private.assert_admin(p_admin);
  return jsonb_build_object(
    'registered_users', (select count(*) from public.user_profiles),
    'active_users_30d', (
      select count(*) from public.user_profiles p join auth.users u on u.id = p.user_id
      where greatest(p.last_active_at, u.last_sign_in_at) >= now() - interval '30 days'
    ),
    'pending_invites', (select count(*) from public.invites i where i.status = 'pending' and i.expires_at > now()),
    'new_feedback', (select count(*) from public.feedback f where f.status = 'new'),
    'ai_spent_usd', v_budget -> 'spent_usd',
    'ai_budget_usd', v_budget -> 'budget_usd',
    'storage_bytes', (select coalesce(sum((o.metadata ->> 'size')::bigint), 0) from storage.objects o),
    'database_bytes', pg_database_size(current_database()),
    'errors_7d', (
      select coalesce(sum(e.count), 0) from public.error_logs e
      where e.last_at >= now() - interval '7 days' and e.severity in ('warning', 'critical')
    ),
    'critical_errors_7d', (
      select coalesce(sum(e.count), 0) from public.error_logs e
      where e.last_at >= now() - interval '7 days' and e.severity = 'critical'
    ),
    'health_problems', to_jsonb(private.health_problems()),
    -- 待處理：這個月或下個月還沒發佈、沒改過的草稿，取最早一張（1 日 08:00 前等發佈的是這個月的）
    'seasonal_draft', (
      select jsonb_build_object('year', c.year, 'month', c.month, 'publish_on', make_date(c.year, c.month, 1))
      from public.seasonal_cards c
      where c.status = 'draft' and c.edited_at is null
        and make_date(c.year, c.month, 1) in (v_month, (v_month + interval '1 month')::date)
      order by c.year, c.month
      limit 1
    ),
    -- 和字典審查的清單同一份條件；只回有幾個菜名，不回人數
    'unmatched_new', (select count(*) from private.reviewable_dish_names() u where u.review_status = 'new'),
    'open_ai_alerts', (select count(*) from public.ai_usage_alerts a where a.resolved_at is null),
    -- 容量的上限：人數由後台設定，其他是 Supabase 免費方案的額度（04〈免費方案的限制〉）
    'max_users', (select c.max_users from public.app_config c),
    'storage_limit_bytes', 1024::bigint * 1024 * 1024,
    'database_limit_bytes', 500::bigint * 1024 * 1024
  );
end;
$$;

---------------------------------------------------------------------------
-- 3. 錯誤紀錄
---------------------------------------------------------------------------
-- error_logs 每小時、每個分析 ID 各一筆，這裡再合併：來源、種類、位置、嚴重程度、版本、平台都一樣的算一種
create function public.admin_list_errors(p_admin uuid, p_days integer default 7, p_critical_only boolean default false)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.assert_admin(p_admin);
  if p_days is null or p_days not in (7, 30) or p_critical_only is null then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  return jsonb_build_object(
    -- 從沒回報過的不標成過期
    'runs', (
      select jsonb_agg(jsonb_build_object('id', r.id, 'last_ok_at', r.last_ok_at, 'stale', r.stale and r.last_ok_at is not null) order by r.ord)
      from private.scheduled_runs() r
    ),
    'errors', coalesce((
      select jsonb_agg(to_jsonb(t) order by t.last_at desc, t.source, t.kind, t.location)
      from (
        select e.source, e.kind, e.location, e.severity, e.app_version, e.platform,
               sum(e.count) as count, min(e.first_at) as first_at, max(e.last_at) as last_at
        from public.error_logs e
        where e.last_at >= now() - make_interval(days => p_days)
          and (e.severity = 'critical' or (e.severity = 'warning' and not p_critical_only))
        group by e.source, e.kind, e.location, e.severity, e.app_version, e.platform
        order by max(e.last_at) desc, e.source, e.kind, e.location
        limit 100
      ) t
    ), '[]'::jsonb)
  );
end;
$$;

revoke execute on function public.admin_list_errors(uuid, integer, boolean) from public, anon, authenticated;
grant execute on function public.admin_list_errors(uuid, integer, boolean) to service_role;
