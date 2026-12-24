-- 2-136 後台數據補齊（14 第四節）：有些功能使用次數要看事件的屬性，另外產生分段的列。
-- 只讀 product_events 的白名單屬性，不含任何內容。

-- 一個月的分段列。全站次數，不分人，不套 5 人下限。事件只會增加，重跑只會更新成一樣或更大的數字。
create function private.rollup_event_segments(p_month text) returns void
language sql security definer set search_path = '' as $$
  insert into public.product_metrics_monthly as m (month, metric, segment, value, sample_size)
  select p_month, 'event:' || s.name, s.segment, count(*), count(distinct s.analytics_id)
  from (
    select e.name, e.analytics_id,
      case
        -- 新手引導每一步的開始、完成、跳過
        when e.name = 'onboarding.step'
          and e.props ->> 'step' in ('inviter_cooks', 'install', 'done', 'vision')
          and e.props ->> 'action' in ('start', 'complete', 'skip')
          then 'step:' || (e.props ->> 'step') || ':' || (e.props ->> 'action')
        -- 推播的開啟（關閉不算）
        when e.name = 'push.toggled' and e.props ->> 'enabled' = 'true' then 'enabled:true'
        -- 圖卡分享：取消的不算
        when e.name in ('footprint.shared', 'cook_card.shared') and e.props ->> 'result' in ('shared', 'downloaded')
          then 'result:done'
      end as segment
    from public.product_events e
    where e.name in ('onboarding.step', 'push.toggled', 'footprint.shared', 'cook_card.shared')
      and e.at >= (p_month || '-01')::date::timestamp at time zone 'Asia/Taipei'
      and e.at < ((p_month || '-01')::date + interval '1 month')::timestamp at time zone 'Asia/Taipei'
  ) s
  where s.segment is not null
  group by s.name, s.segment
  on conflict (month, metric, segment) do update
    set value = excluded.value, sample_size = excluded.sample_size, updated_at = now()
    where (m.value, m.sample_size) is distinct from (excluded.value, excluded.sample_size);
$$;

revoke execute on function private.rollup_event_segments(text) from public, anon, authenticated;

-- 每月匯總多產生上面的分段列，其他照舊
CREATE OR REPLACE FUNCTION private.rollup_product_metrics(p_month text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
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

  -- 菜名怎麼對到一道菜（14〈AI 整理〉）：這個月發佈的紀錄、收進的想做各有幾筆。只有筆數，不含菜名
  insert into public.product_metrics_monthly (month, metric, segment, value, sample_size)
  select p_month, m.metric, '', m.value, v_users
  from (
    select 'cooks_dish_' || k.by as metric, count(c.by)::numeric as value
    from (values ('exact'), ('suffix'), ('ai'), ('admin'), ('none')) k(by)
    left join (
      select case coalesce(v.dish_matched_by, 'none') when 'dictionary' then 'exact' else coalesce(v.dish_matched_by, 'none') end as by
      from public.cooks c left join public.versions v on v.id = c.version_id
      where c.status = 'published' and c.published_at >= v_start and c.published_at < v_end
    ) c on c.by = k.by
    group by k.by
    union all
    -- 想做沒有記是怎麼對到的，用同一套比對函式回推；other 是跟著來源或從一道菜的頁面收的
    select 'wishes_dish_' || k.by, count(w.by)
    from (values ('exact'), ('suffix'), ('other'), ('none')) k(by)
    left join (
      select case when w.dish_id is null then 'none'
                  when private.match_dish(w.title) = w.dish_id then 'exact'
                  when private.match_dish_suffix(w.title) = w.dish_id then 'suffix'
                  else 'other' end as by
      from public.wishes w where w.created_at >= v_start and w.created_at < v_end
    ) w on w.by = k.by
    group by k.by
  ) m
  on conflict (month, metric, segment) do update
    set value = excluded.value, sample_size = excluded.sample_size, updated_at = now();

  -- 每個事件：次數與有幾個分析 ID 做過（全站一律產生）
  insert into public.product_metrics_monthly (month, metric, segment, value, sample_size)
  select p_month, 'event:' || e.name, '', count(*), count(distinct e.analytics_id)
  from public.product_events e where e.at >= v_start and e.at < v_end
  group by e.name
  on conflict (month, metric, segment) do update
    set value = excluded.value, sample_size = excluded.sample_size, updated_at = now();

  perform private.rollup_event_segments(p_month);

  -- 分組細項（依平台的開啟次數）：人數少於 5 的分組不產生；以前產生過現在不夠的也刪掉
  delete from public.product_metrics_monthly where month = p_month and segment like 'platform:%';
  insert into public.product_metrics_monthly (month, metric, segment, value, sample_size)
  select p_month, 'event:app.open', 'platform:' || e.platform, count(*), count(distinct e.analytics_id)
  from public.product_events e where e.at >= v_start and e.at < v_end and e.name = 'app.open'
  group by e.platform
  having count(distinct e.analytics_id) >= 5;
end;
$_$;

-- 回填：已經匯總過的月份（含還沒結束的這個月）只補分段列，不重算整個月，既有的列不動
select private.rollup_event_segments(t.month) from (select distinct month from public.product_metrics_monthly) t;
