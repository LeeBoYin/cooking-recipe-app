-- 2-09a 後台與數據：字典審查、總覽、產品數據每月匯總（02 N；14 第二～四節；16 第三、五、九節）
-- 全部只有統計與菜名字串：不含紀錄內文、留言、想做的備註，也不連到是誰寫的。

---------------------------------------------------------------------------
-- 一、事件白名單補 invite.created（和 packages/core 的白名單一致，有測試比對）
---------------------------------------------------------------------------
create or replace function private.product_event_names()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['app.open', 'screen.view', 'cook.start', 'cook.photos_picked', 'cook.publish', 'cook.abandon', 'cook.draft_saved', 'cook.draft_published', 'cook.edited', 'cook.starred', 'cook.deleted', 'cook.restored', 'version.branched', 'link.pasted', 'share_in.received', 'wish.add', 'wish.cooked', 'wish.deleted', 'friend.added', 'friend.muted', 'friend.removed', 'friend.blocked', 'friend.suggestion_dismissed', 'welcome.hidden', 'invite.created', 'social.reaction', 'social.comment', 'social.comment_deleted', 'notification.opened', 'feed.end_reached', 'feed.new_loaded', 'onboarding.step', 'settings.changed', 'error']
$$;

---------------------------------------------------------------------------
-- 二、認不出來的菜名（字典審查）
---------------------------------------------------------------------------
-- 每天從「沒有 dish_id 的版本」的已發佈紀錄匯總菜名；只存菜名與寫過的人數，不存是誰寫的。
create table public.unmatched_dish_names (
  name_key text primary key check (name_key = lower(btrim(name_key)) and name_key <> ''),
  name text not null,
  user_count integer not null check (user_count >= 1),
  cook_count integer not null check (cook_count >= 1),
  last_seen_at timestamptz not null,
  review_status text not null default 'new' check (review_status in ('new', 'seen', 'skip')),
  updated_at timestamptz not null default now()
);

alter table public.unmatched_dish_names enable row level security;
revoke all on public.unmatched_dish_names from public, anon, authenticated, service_role;

create function private.refresh_unmatched_dish_names()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  with agg as (
    select lower(btrim(c.title)) as name_key,
           (array_agg(btrim(c.title) order by c.published_at desc))[1] as name,
           count(distinct c.user_id)::integer as user_count,
           count(*)::integer as cook_count,
           max(c.published_at) as last_seen_at
    from public.cooks c
    join public.versions v on v.id = c.version_id
    where v.dish_id is null and c.status = 'published' and c.deleted_at is null and c.purged_at is null
      and c.user_id is not null and btrim(c.title) <> ''
    group by 1
  ), up as (
    insert into public.unmatched_dish_names as u (name_key, name, user_count, cook_count, last_seen_at)
      select name_key, name, user_count, cook_count, last_seen_at from agg
      on conflict (name_key) do update
        set name = excluded.name, user_count = excluded.user_count, cook_count = excluded.cook_count,
            last_seen_at = excluded.last_seen_at, updated_at = now()
    returning 1
  )
  delete from public.unmatched_dish_names u where not exists (select 1 from agg a where a.name_key = u.name_key);
end;
$$;
revoke execute on function private.refresh_unmatched_dish_names() from public, anon, authenticated, service_role;

-- 只回兩個人以上寫過的菜名
create function public.admin_list_unmatched_dishes(p_admin uuid, p_status text default 'new')
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.assert_admin(p_admin);
  if p_status not in ('new', 'seen', 'skip', 'all') then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'name_key', u.name_key, 'name', u.name, 'user_count', u.user_count, 'cook_count', u.cook_count,
      'last_seen_at', u.last_seen_at, 'review_status', u.review_status
    ) order by u.user_count desc, u.last_seen_at desc)
    from public.unmatched_dish_names u
    where u.user_count >= 2 and (p_status = 'all' or u.review_status = p_status)
  ), '[]'::jsonb);
end;
$$;

create function public.admin_review_dish_name(p_admin uuid, p_name_key text, p_status text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.assert_admin(p_admin);
  if p_status not in ('new', 'seen', 'skip') then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  update public.unmatched_dish_names set review_status = p_status, updated_at = now()
    where name_key = p_name_key and user_count >= 2;
  if not found then
    raise exception 'dish_name_not_found' using errcode = 'P0002';
  end if;
  perform private.audit_admin(p_admin, 'dish_name.review', 'dish_name', p_name_key, jsonb_build_object('status', p_status));
end;
$$;

-- AI 對應的菜抽查：同一個菜名被 AI 對到哪一道菜，只列兩個人以上寫過的
create function public.admin_list_ai_matched_dishes(p_admin uuid, p_limit integer default 100)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.assert_admin(p_admin);
  return coalesce((
    select jsonb_agg(r order by (r ->> 'user_count')::int desc, r ->> 'name')
    from (
      select jsonb_build_object(
        'name', (array_agg(btrim(c.title)))[1], 'dish_id', d.id, 'dish_name', d.name,
        'user_count', count(distinct c.user_id), 'cook_count', count(*)
      ) as r
      from public.cooks c
      join public.versions v on v.id = c.version_id and v.dish_matched_by = 'ai'
      join public.dishes d on d.id = v.dish_id
      where c.status = 'published' and c.deleted_at is null and c.purged_at is null
        and c.user_id is not null and btrim(c.title) <> ''
      group by lower(btrim(c.title)), d.id, d.name
      having count(distinct c.user_id) >= 2
      order by count(distinct c.user_id) desc
      limit least(greatest(coalesce(p_limit, 100), 1), 200)
    ) t
  ), '[]'::jsonb);
end;
$$;

---------------------------------------------------------------------------
-- 三、總覽
---------------------------------------------------------------------------
create function public.admin_get_overview(p_admin uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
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
    )
  );
end;
$$;

---------------------------------------------------------------------------
-- 四、產品數據每月匯總
---------------------------------------------------------------------------
-- 月份用台灣的日曆。segment 空字串＝全站（一律產生）；分組（依平台）人數少於 5 不產生。
create table public.product_metrics_monthly (
  month text not null check (month ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$'),
  metric text not null check (metric ~ '^[a-z_.:]{1,64}$'),
  segment text not null default '' check (segment ~ '^[a-z_:]{0,32}$'),
  value numeric not null,
  sample_size integer not null check (sample_size >= 0),
  updated_at timestamptz not null default now(),
  primary key (month, metric, segment)
);
alter table public.product_metrics_monthly enable row level security;
revoke all on public.product_metrics_monthly from public, anon, authenticated, service_role;

create function private.rollup_product_metrics(p_month text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_start timestamptz := (p_month || '-01')::date::timestamp at time zone 'Asia/Taipei';
  v_end timestamptz := ((p_month || '-01')::date + interval '1 month')::timestamp at time zone 'Asia/Taipei';
  v_users integer;
  v_authors integer;
begin
  if p_month !~ '^20[0-9]{2}-(0[1-9]|1[0-2])$' then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  select count(*) into v_users from public.user_profiles p where p.created_at < v_end;
  select count(distinct c.user_id) into v_authors from public.cooks c
    where c.status = 'published' and c.published_at >= v_start and c.published_at < v_end and c.user_id is not null;

  insert into public.product_metrics_monthly (month, metric, segment, value, sample_size)
  select p_month, m.metric, '', m.value, m.sample from (values
    ('users_registered', v_users::numeric, v_users),
    ('cooks_published', (select count(*) from public.cooks c where c.status = 'published' and c.published_at >= v_start and c.published_at < v_end)::numeric, v_users),
    ('cook_authors_ratio', case when v_users > 0 then round(v_authors::numeric / v_users, 4) else 0 end, v_users),
    ('continue_cooks', (select count(*) from public.cook_sources s join public.cooks c on c.id = s.cook_id
        where s.kind = 'continue' and c.status = 'published' and c.published_at >= v_start and c.published_at < v_end)::numeric, v_users),
    ('adopt_cooks', (select count(*) from public.cook_sources s join public.cooks c on c.id = s.cook_id
        where s.kind = 'adopt' and c.status = 'published' and c.published_at >= v_start and c.published_at < v_end)::numeric, v_users),
    ('wishes_added', (select count(*) from public.wishes w where w.created_at >= v_start and w.created_at < v_end)::numeric, v_users),
    ('friendships_accepted', (select count(*) from public.friendships f where f.status = 'accepted' and f.accepted_at >= v_start and f.accepted_at < v_end)::numeric, v_users),
    ('comments', (select count(*) from public.comments c where c.created_at >= v_start and c.created_at < v_end)::numeric, v_users),
    ('reactions', (select count(*) from public.reactions r where r.created_at >= v_start and r.created_at < v_end)::numeric, v_users),
    ('ai_cost_usd', coalesce((select sum(s.total_usd) from public.ai_spend_monthly s where s.month = p_month and s.scope = 'global'), 0)::numeric, v_users)
  ) as m(metric, value, sample)
  on conflict (month, metric, segment) do update
    set value = excluded.value, sample_size = excluded.sample_size, updated_at = now();

  -- 每個事件：次數與有幾個分析 ID 做過（全站一律產生）
  insert into public.product_metrics_monthly (month, metric, segment, value, sample_size)
  select p_month, 'event:' || e.name, '', count(*), count(distinct e.analytics_id)
  from public.product_events e where e.at >= v_start and e.at < v_end
  group by e.name
  on conflict (month, metric, segment) do update
    set value = excluded.value, sample_size = excluded.sample_size, updated_at = now();

  -- 分組細項（依平台的開啟次數）：人數少於 5 的分組不產生；以前產生過現在不夠的也刪掉
  delete from public.product_metrics_monthly where month = p_month and segment like 'platform:%';
  insert into public.product_metrics_monthly (month, metric, segment, value, sample_size)
  select p_month, 'event:app.open', 'platform:' || e.platform, count(*), count(distinct e.analytics_id)
  from public.product_events e where e.at >= v_start and e.at < v_end and e.name = 'app.open'
  group by e.platform
  having count(distinct e.analytics_id) >= 5;
end;
$$;
revoke execute on function private.rollup_product_metrics(text) from public, anon, authenticated, service_role;

-- 每日：重算本月與上個月（事件被刪之前，月份一定已經匯總過）
create function private.rollup_recent_product_metrics()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now date := (now() at time zone 'Asia/Taipei')::date;
begin
  perform private.rollup_product_metrics(to_char(v_now, 'YYYY-MM'));
  perform private.rollup_product_metrics(to_char(v_now - interval '1 month', 'YYYY-MM'));
end;
$$;
revoke execute on function private.rollup_recent_product_metrics() from public, anon, authenticated, service_role;

-- 13 個月前的原始事件：只刪已經匯總過的月份（匯總表最新的月份之前）
create function private.purge_old_product_events()
returns void
language sql
security definer
set search_path = ''
as $$
  delete from public.product_events e
  where e.at < now() - interval '13 months'
    and to_char(e.at at time zone 'Asia/Taipei', 'YYYY-MM') <= coalesce((select max(m.month) from public.product_metrics_monthly m), '');
$$;
revoke execute on function private.purge_old_product_events() from public, anon, authenticated, service_role;

create function public.admin_get_product_metrics(p_admin uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.assert_admin(p_admin);
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'month', m.month, 'metric', m.metric, 'segment', m.segment, 'value', m.value, 'sample_size', m.sample_size
    ) order by m.month desc, m.metric, m.segment)
    from public.product_metrics_monthly m
    where m.month >= to_char((now() at time zone 'Asia/Taipei') - interval '12 months', 'YYYY-MM')
  ), '[]'::jsonb);
end;
$$;

---------------------------------------------------------------------------
-- 五、排程
---------------------------------------------------------------------------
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
    'purge_deleted_wishes', 'purge_deleted_cooks', 'purge_unclaimed_accounts',
    'refresh_unmatched_dish_names', 'rollup_recent_product_metrics', 'purge_old_product_events'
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

-- 每月 1 日（台灣時間 3:30）：產生上個月的匯總
create function private.rollup_last_month_product_metrics()
returns void
language sql
security definer
set search_path = ''
as $$
  select private.rollup_product_metrics(to_char(((now() at time zone 'Asia/Taipei')::date - interval '1 month'), 'YYYY-MM'));
$$;
revoke execute on function private.rollup_last_month_product_metrics() from public, anon, authenticated, service_role;
select cron.schedule('monthly-product-metrics', '30 19 1 * *', $$select private.rollup_last_month_product_metrics()$$);

---------------------------------------------------------------------------
-- 六、權限：admin_* 只有服務權限
---------------------------------------------------------------------------
revoke execute on function public.admin_list_unmatched_dishes(uuid, text) from public, anon, authenticated;
revoke execute on function public.admin_review_dish_name(uuid, text, text) from public, anon, authenticated;
revoke execute on function public.admin_list_ai_matched_dishes(uuid, integer) from public, anon, authenticated;
revoke execute on function public.admin_get_overview(uuid) from public, anon, authenticated;
revoke execute on function public.admin_get_product_metrics(uuid) from public, anon, authenticated;
grant execute on function public.admin_list_unmatched_dishes(uuid, text) to service_role;
grant execute on function public.admin_review_dish_name(uuid, text, text) to service_role;
grant execute on function public.admin_list_ai_matched_dishes(uuid, integer) to service_role;
grant execute on function public.admin_get_overview(uuid) to service_role;
grant execute on function public.admin_get_product_metrics(uuid) to service_role;
