-- 時節卡：每月的草稿、發佈與推播（2-119；03〈寫每月的時節卡〉、16 第五、六、九節）
-- 25 日排一個 seasonal_draft 任務寫下個月的草稿 → 通知系統管理員 → 1 日 08:00 發佈、推播給每個人。
-- 事實都由這裡給（日曆、字典）；background-jobs 只負責叫 Claude 與檢查文字。

---------------------------------------------------------------------------
-- 1. 背景任務的種類、通知、設定
---------------------------------------------------------------------------
alter table public.background_jobs drop constraint background_jobs_kind_check;
alter table public.background_jobs
  add constraint background_jobs_kind_check
  check (kind in ('organize_cook', 'compare_versions', 'storage_cleanup', 'push', 'seasonal_calendar', 'seasonal_draft'));

-- seasonal_draft：只給系統管理員，草稿好了。不能關，所以沒有對應的設定。
alter table public.notifications
  add column seasonal_card_id uuid references public.seasonal_cards (id) on delete cascade;
alter table public.notifications drop constraint notifications_type_check;
alter table public.notifications add constraint notifications_type_check check (type in (
  'wish_your_cook', 'continued_your_cook', 'comment', 'comment_reply', 'thread_reply', 'reaction', 'comment_reaction',
  'invitee_joined', 'friend_request', 'try_later_your_cook', 'adopted_your_cook', 'look_invite', 'feedback_reply',
  'system_alert', 'seasonal_draft'));
alter table public.notifications add constraint notifications_seasonal_card_check
  check ((type = 'seasonal_draft') = (seasonal_card_id is not null));
create index notifications_seasonal_card on public.notifications (seasonal_card_id) where seasonal_card_id is not null;

-- seasonal_card：每月 1 號的推播（不是通知）；沒設定就是開著
alter table public.user_settings drop constraint user_settings_notify_check;
alter table public.user_settings add constraint user_settings_notify_check check (extensions.jsonb_matches_schema('{
      "type": "object",
      "required": ["schemaVersion"],
      "additionalProperties": false,
      "properties": {
        "schemaVersion": { "const": 1 },
        "wish_your_cook": { "type": "boolean" },
        "continued_your_cook": { "type": "boolean" },
        "comment": { "type": "boolean" },
        "comment_reply": { "type": "boolean" },
        "reaction": { "type": "boolean" },
        "comment_reaction": { "type": "boolean" },
        "invitee_joined": { "type": "boolean" },
        "friend_request": { "type": "boolean" },
        "try_later_your_cook": { "type": "boolean" },
        "adopted_your_cook": { "type": "boolean" },
        "look_invite": { "type": "boolean" },
        "seasonal_card": { "type": "boolean" }
      }
    }'::json, notify));

-- 進 App 時「朋友最近的動靜」不算給管理員的通知
create or replace function private.last_friend_activity(p_user uuid) RETURNS timestamp with time zone
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select max(n.updated_at) from public.notifications n
  where n.user_id = p_user and n.type not in ('feedback_reply', 'system_alert', 'seasonal_draft');
$$;

---------------------------------------------------------------------------
-- 2. AI 用量：時節卡不是為哪一個人寫的，沒有使用者
---------------------------------------------------------------------------
alter table public.ai_usage_records alter column user_id drop not null;

create or replace function public.ai_record_usage(p_user uuid, p_task text, p_model text, p_input_tokens integer, p_output_tokens integer, p_cache_read_tokens integer, p_cache_write_tokens integer, p_cost_usd numeric, p_ok boolean, p_latency_ms integer DEFAULT NULL::integer, p_input_hash text DEFAULT NULL::text, p_input_ratio integer DEFAULT NULL::integer, p_session_id text DEFAULT NULL::text, p_now timestamp with time zone DEFAULT now()) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_cfg public.app_config;
  v_anom jsonb;
  v_month text := to_char(p_now at time zone 'utc', 'YYYY-MM');
  v_budget jsonb;
  v_n integer;
  v_m integer;
  v_thr numeric;
begin
  select * into v_cfg from public.app_config c where c.id;
  v_anom := v_cfg.ai_protection -> 'anomaly';

  insert into public.ai_usage_records (user_id, task, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens,
      cost_usd, ok, latency_ms, input_hash, input_ratio, session_id, created_at)
    values (p_user, p_task, p_model, p_input_tokens, p_output_tokens, p_cache_read_tokens, p_cache_write_tokens,
      p_cost_usd, p_ok, p_latency_ms, p_input_hash, p_input_ratio, p_session_id, p_now);

  -- 沒有使用者的任務（時節卡）只算進全站的花費
  if p_user is not null then
    insert into public.ai_spend_monthly as m (month, scope, user_id, total_usd, call_count, updated_at)
      values (v_month, 'user', p_user, p_cost_usd, 1, p_now)
      on conflict (month, scope, user_id) do update
        set total_usd = m.total_usd + excluded.total_usd, call_count = m.call_count + 1, updated_at = p_now;
  end if;
  insert into public.ai_spend_monthly as m (month, scope, user_id, total_usd, call_count, updated_at)
    values (v_month, 'global', null, p_cost_usd, 1, p_now)
    on conflict (month, scope, user_id) do update
      set total_usd = m.total_usd + excluded.total_usd, call_count = m.call_count + 1, updated_at = p_now;

  -- 全站預算：每個月各提醒一次
  v_budget := private.ai_budget_state(p_now);
  if (v_budget ->> 'state') in ('degraded', 'exhausted') then
    perform private.ai_raise_alert(null, 'budget_80', 'budget_80:' || v_month, v_budget - 'state', p_now);
  end if;
  if v_budget ->> 'state' = 'exhausted' then
    perform private.ai_raise_alert(null, 'budget_100', 'budget_100:' || v_month, v_budget - 'state', p_now);
  end if;

  -- 以下的異常偵測都是看「同一個人」
  if p_user is null then
    return;
  end if;

  -- 異常一：同樣的輸入一小時內重複很多次
  if p_input_hash is not null then
    select count(*) into v_n from public.ai_usage_records r
      where r.user_id = p_user and r.input_hash = p_input_hash
        and r.created_at > p_now - interval '1 hour' and r.created_at <= p_now;
    if v_n >= (v_anom ->> 'repeatedInputCount')::integer then
      perform private.ai_raise_alert(p_user, 'repeated_input',
        'repeated_input:' || p_user || ':' || left(p_input_hash, 8) || ':' || to_char(date_trunc('hour', p_now at time zone 'utc'), 'YYYY-MM-DD"T"HH24'),
        jsonb_build_object('count_in_hour', v_n, 'task', p_task), p_now);
    end if;
  end if;

  -- 異常二：最近連續很多次的輸入長度都貼著上限
  v_thr := (v_anom ->> 'oversizedRatio')::numeric * 100;
  if p_input_ratio is not null and p_input_ratio >= v_thr then
    select count(*), count(*) filter (where t.input_ratio >= v_thr) into v_n, v_m from (
      select r.input_ratio from public.ai_usage_records r
        where r.user_id = p_user and r.created_at <= p_now
        order by r.created_at desc, r.id desc
        limit (v_anom ->> 'oversizedStreak')::integer
    ) t;
    if v_n = (v_anom ->> 'oversizedStreak')::integer and v_m = v_n then
      perform private.ai_raise_alert(p_user, 'oversized_input',
        'oversized_input:' || p_user || ':' || to_char(p_now at time zone 'utc', 'YYYY-MM-DD'),
        jsonb_build_object('streak', v_n, 'task', p_task), p_now);
    end if;
  end if;

  -- 異常三：短時間內多個裝置（登入工作階段）同時大量呼叫
  select count(*), count(distinct r.session_id) into v_n, v_m from public.ai_usage_records r
    where r.user_id = p_user and r.created_at > p_now - make_interval(mins => (v_anom ->> 'burstWindowMinutes')::integer)
      and r.created_at <= p_now;
  if v_n >= (v_anom ->> 'burstCalls')::integer and v_m >= (v_anom ->> 'burstDevices')::integer then
    perform private.ai_raise_alert(p_user, 'multi_device_burst',
      'multi_device_burst:' || p_user || ':' || to_char(p_now at time zone 'utc', 'YYYY-MM-DD') || ':'
        || (extract(epoch from p_now)::bigint / (60 * (v_anom ->> 'burstWindowMinutes')::integer)),
      jsonb_build_object('calls', v_n, 'devices', v_m), p_now);
  end if;
end;
$$;

create or replace function public.ai_record_outcome(p_user uuid, p_task text, p_outcome text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if p_outcome is null or p_outcome not in ('passed', 'rewritten', 'blocked') then
    raise exception '結果代號不在清單內' using errcode = '22023';
  end if;
  update public.ai_usage_records
     set outcome = p_outcome
   where id = (
     select r.id from public.ai_usage_records r
      where r.user_id is not distinct from p_user and r.task = p_task and r.outcome is null
        and r.created_at > now() - interval '10 minutes'
      order by r.created_at desc
      limit 1
   );
end;
$$;

---------------------------------------------------------------------------
-- 3. 排草稿任務：台灣時間的下個月；已經有那一張就不排
---------------------------------------------------------------------------
create function private.enqueue_seasonal_draft(p_now timestamptz default now())
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_next date := (date_trunc('month', p_now at time zone 'Asia/Taipei') + interval '1 month')::date;
begin
  insert into public.background_jobs (kind, dedupe_key, payload)
  select 'seasonal_draft', to_char(v_next, 'YYYY-MM'),
    jsonb_build_object('year', extract(year from v_next)::integer, 'month', extract(month from v_next)::integer)
  where not exists (
    select 1 from public.seasonal_cards c
    where c.year = extract(year from v_next) and c.month = extract(month from v_next))
  on conflict (kind, dedupe_key) where status in ('pending', 'running') do nothing;
end;
$$;
revoke execute on function private.enqueue_seasonal_draft(timestamptz) from public, anon, authenticated, service_role;

---------------------------------------------------------------------------
-- 4. 寫草稿要用的事實。known_terms 只給程式檢查用，不送給 AI
---------------------------------------------------------------------------
create function public.seasonal_draft_context(p_job uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_payload jsonb;
  v_year integer;
  v_month integer;
  v_first date;
  v_last date;
  v_dict jsonb;
begin
  select j.payload into v_payload from public.background_jobs j
    where j.id = p_job and j.kind = 'seasonal_draft' and j.status = 'running';
  if not found then
    raise exception 'job_not_running' using errcode = 'P0002';
  end if;
  v_year := (v_payload ->> 'year')::integer;
  v_month := (v_payload ->> 'month')::integer;
  if exists (select 1 from public.seasonal_cards c where c.year = v_year and c.month = v_month) then
    return jsonb_build_object('exists', true);
  end if;
  v_first := make_date(v_year, v_month, 1);
  v_last := (v_first + interval '1 month')::date - 1;
  select c.data into v_dict from public.dict_calendar c;

  return jsonb_build_object(
    'exists', false,
    'year', v_year,
    'month', v_month,
    'ai_enabled', (select c.ai_enabled from public.app_config c),
    'holidays', coalesce((
      select jsonb_agg(jsonb_build_object(
          'name', x ->> 'name', 'date', h.date, 'summary', x ->> 'summary',
          'dishes', coalesce((
            select jsonb_agg(d.name order by i.ord)
            from jsonb_array_elements_text(x -> 'dishIds') with ordinality as i(id, ord)
            join public.dishes d on d.id = i.id
          ), '[]'::jsonb)) order by h.date, h.holiday_id)
      from private.calendar_holidays(v_first, v_last) h
      join jsonb_array_elements(v_dict -> 'holidays') x on x ->> 'id' = h.holiday_id
    ), '[]'::jsonb),
    'long_weekends', coalesce((
      select jsonb_agg(jsonb_build_object('start', w.start_date, 'end', w.end_date, 'notes', to_jsonb(w.notes)) order by w.start_date)
      from private.calendar_long_weekends(v_first, v_last) w
    ), '[]'::jsonb),
    'items', coalesce((
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
          'name', x.item ->> 'name', 'group', x.item ->> 'group', 'origin', x.item ->> 'origin', 'note', x.item ->> 'note')) order by x.ord)
      from jsonb_array_elements(v_dict -> 'items') with ordinality as x(item, ord)
      where x.item -> 'months' @> to_jsonb(v_month)
    ), '[]'::jsonb),
    'previous', (
      select jsonb_build_object('title', c.title, 'body', c.body)
      from public.seasonal_cards c
      where make_date(c.year, c.month, 1) < v_first
      order by c.year desc, c.month desc
      limit 1),
    'known_terms', (
      select coalesce(jsonb_agg(distinct t.term), '[]'::jsonb)
      from (
        select unnest(i.name || i.aliases) from public.dict_ingredients i
        union all
        select unnest(d.name || d.aliases) from public.dishes d where not d.deprecated
        union all
        select x ->> 'name' from jsonb_array_elements(v_dict -> 'items') x
        union all
        select x ->> 'name' from jsonb_array_elements(v_dict -> 'holidays') x
      ) t(term)
      where char_length(t.term) >= 2)
  );
end;
$$;
revoke execute on function public.seasonal_draft_context(uuid) from public, anon, authenticated;
grant execute on function public.seasonal_draft_context(uuid) to service_role;

---------------------------------------------------------------------------
-- 5. 程式版本：固定句型、只放事實。日曆沒抓到時只寫食材
---------------------------------------------------------------------------
create function private.seasonal_template(p_year integer, p_month integer, out title text, out body text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_first date := make_date(p_year, p_month, 1);
  v_last date := (v_first + interval '1 month')::date - 1;
  v_dict jsonb;
  v_terms text[];
  v_days text[];
  v_items text[];
begin
  select c.data into v_dict from public.dict_calendar c;

  -- 節氣進標題；節氣與節日依日期排，最多 5 個進短文
  select array_agg(d.name order by d.n) filter (where d.is_term),
         array_agg(d.day || ' 日的' || d.name order by d.n) filter (where d.n <= 5)
    into v_terms, v_days
  from (
    select x ->> 'name' as name, extract(day from h.date)::integer as day, h.solar_term_at is not null as is_term,
      row_number() over (order by h.date, h.holiday_id) as n
    from private.calendar_holidays(v_first, v_last) h
    join jsonb_array_elements(v_dict -> 'holidays') x on x ->> 'id' = h.holiday_id
  ) d;

  -- 蔬菜 3 樣、水果 2 樣、海鮮 1 樣，照字典的順序
  select array_agg(i.name order by i.grp, i.ord) into v_items
  from (
    select x.item ->> 'name' as name, x.ord,
      array_position(array['vegetable', 'fruit', 'seafood'], x.item ->> 'group') as grp,
      row_number() over (partition by x.item ->> 'group' order by x.ord) as n
    from jsonb_array_elements(v_dict -> 'items') with ordinality as x(item, ord)
    where x.item -> 'months' @> to_jsonb(p_month)
  ) i
  where i.n <= case i.grp when 1 then 3 when 2 then 2 else 1 end;

  title := case when v_terms is null then p_month || ' 月的當季食材'
                else p_month || ' 月，' || array_to_string(v_terms, '和') end;
  body := coalesce('這個月有 ' || array_to_string(v_days, '、') || '。', '')
       || coalesce('市場上，' || array_to_string(v_items, '、') || '正好。', '');
  if body = '' then
    body := p_month || ' 月到了。';
  end if;
  title := left(title, 20);
  body := left(body, 150);
end;
$$;
revoke execute on function private.seasonal_template(integer, integer) from public, anon, authenticated, service_role;

---------------------------------------------------------------------------
-- 6. 存草稿：沒給文字就用程式版本；已經有那一張（草稿或已發佈）就不動它
---------------------------------------------------------------------------
create function public.complete_seasonal_draft(p_job uuid, p_title text default null, p_body text default null)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payload jsonb;
  v_year integer;
  v_month integer;
  v_title text := p_title;
  v_body text := p_body;
  v_source text := 'ai';
  v_card uuid;
begin
  select j.payload into v_payload from public.background_jobs j
    where j.id = p_job and j.kind = 'seasonal_draft' and j.status = 'running' for update;
  if not found then
    raise exception 'job_not_running' using errcode = 'P0002';
  end if;
  v_year := (v_payload ->> 'year')::integer;
  v_month := (v_payload ->> 'month')::integer;

  if v_title is null or v_body is null then
    select t.title, t.body into v_title, v_body from private.seasonal_template(v_year, v_month) t;
    v_source := 'template';
  end if;
  insert into public.seasonal_cards (year, month, status, source, title, body)
    values (v_year, v_month, 'draft', v_source, v_title, v_body)
    on conflict (year, month) do nothing
    returning id into v_card;

  update public.background_jobs set status = 'done', last_error = null, locked_at = null where id = p_job;
  if v_card is null then
    return 'exists';
  end if;

  insert into public.notifications (user_id, type, actor_ids, actor_count, item_count, seasonal_card_id)
  select p.user_id, 'seasonal_draft', '{}', 0, 1, v_card
  from public.user_profiles p
  where p.role = 'system_admin' and p.status = 'active';
  return v_source;
end;
$$;
revoke execute on function public.complete_seasonal_draft(uuid, text, text) from public, anon, authenticated;
grant execute on function public.complete_seasonal_draft(uuid, text, text) to service_role;

---------------------------------------------------------------------------
-- 7. 叫 push：通知與時節卡共用；送不出去不影響原本的動作
---------------------------------------------------------------------------
create function private.call_push(p_body jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text;
  v_token text;
begin
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'push_url';
  select decrypted_secret into v_token from vault.decrypted_secrets where name = 'background_jobs_token';
  if v_url is null or v_token is null then
    return;
  end if;
  perform net.http_post(
    url := v_url,
    headers := jsonb_build_object('content-type', 'application/json', 'authorization', 'Bearer ' || v_token),
    body := p_body,
    timeout_milliseconds := 10000
  );
exception when others then
  null;
end;
$$;
revoke execute on function private.call_push(jsonb) from public, anon, authenticated, service_role;

create or replace function private.send_push_request(p_notification_id uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  select private.call_push(jsonb_build_object('notification_id', p_notification_id));
$$;

---------------------------------------------------------------------------
-- 8. 發佈：台灣時間這個月的那一張。已經發佈過就什麼都不做
---------------------------------------------------------------------------
create function private.publish_seasonal_card(p_now timestamptz default now())
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_year integer := extract(year from p_now at time zone 'Asia/Taipei');
  v_month integer := extract(month from p_now at time zone 'Asia/Taipei');
  v_card public.seasonal_cards;
begin
  insert into public.seasonal_cards (year, month, status, source, title, body)
    select v_year, v_month, 'draft', 'template', t.title, t.body
    from private.seasonal_template(v_year, v_month) t
    where not exists (select 1 from public.seasonal_cards c where c.year = v_year and c.month = v_month)
    on conflict (year, month) do nothing;

  select * into v_card from public.seasonal_cards c
    where c.year = v_year and c.month = v_month for update;
  if v_card.status = 'published' then
    return;
  end if;
  update public.seasonal_cards set status = 'published', published_at = p_now where id = v_card.id;
  insert into public.posts (id, kind, visibility, published_at)
    values (v_card.id, 'seasonal', 'friends', p_now);
  perform private.call_push(jsonb_build_object('seasonal_card_id', v_card.id));
end;
$$;
revoke execute on function private.publish_seasonal_card(timestamptz) from public, anon, authenticated, service_role;

---------------------------------------------------------------------------
-- 9. 推播的內容
---------------------------------------------------------------------------
-- 時節卡：沒關掉的每一個人、每一支登入還在的手機
create function public.push_prepare_seasonal(p_card_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'year', c.year, 'month', c.month, 'title', c.title,
    'subscriptions', coalesce((
      select jsonb_agg(jsonb_build_object('id', s.id, 'endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth_secret))
      from public.push_subscriptions s
      join public.user_profiles p on p.user_id = s.user_id and p.status = 'active'
      left join public.user_settings u on u.user_id = s.user_id
      where coalesce((u.notify ->> 'seasonal_card')::boolean, true)
        -- 和 push_prepare 同一個條件：那次登入還在才送
        and exists (
          select 1 from auth.sessions a
          where a.user_id = s.user_id
            and (s.session_id is null or a.id = s.session_id)
            and (a.not_after is null or a.not_after > now()))
    ), '[]'::jsonb))
  from public.seasonal_cards c
  where c.id = p_card_id and c.status = 'published';
$$;
revoke execute on function public.push_prepare_seasonal(uuid) from public, anon, authenticated;
grant execute on function public.push_prepare_seasonal(uuid) to service_role;

-- 通知的推播與通知中心：多帶 seasonal（哪個月、是不是程式版本），給「草稿好了」用
create or replace function public.push_prepare(p_notification_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  n public.notifications;
  v_names text[];
  v_kind text;
  v_title text;
  v_subs jsonb;
  v_reactions text[];
begin
  select * into n from public.notifications x where x.id = p_notification_id and x.read_at is null;
  if not found then
    return null;
  end if;
  if not exists (select 1 from private.visible_notifications(n.user_id) v where v.id = n.id) then
    return null;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth_secret)), '[]')
    into v_subs
  from public.push_subscriptions s
  where s.user_id = n.user_id
    -- 那次登入還在才送；沒記到是哪一次的（改版前的訂閱），帳號有任何登入就送
    and exists (
      select 1 from auth.sessions a
      where a.user_id = s.user_id
        and (s.session_id is null or a.id = s.session_id)
        and (a.not_after is null or a.not_after > now())
    );
  if jsonb_array_length(v_subs) = 0 then
    return null;
  end if;

  -- 可見範圍的判斷用「收通知的人」的身分
  perform set_config('request.jwt.claims', json_build_object('sub', n.user_id, 'role', 'authenticated')::text, true);

  select coalesce(array_agg(i.display_name order by a.ord), '{}') into v_names
  from unnest(n.actor_ids) with ordinality as a(uid, ord)
  join public.user_identities i on i.user_id = a.uid
  where not private.is_blocked(n.user_id, a.uid) and private.can_see_identity(a.uid);

  if n.post_id is not null then
    select p.kind, coalesce(ck.title, w.title) into v_kind, v_title
    from public.posts p
    left join public.cooks ck on ck.id = p.id and p.kind = 'cook'
    left join public.wishes w on w.id = p.id and p.kind = 'wish'
    where p.id = n.post_id;
  end if;

  -- 反應通知：延遲期間反應全取消了就沒東西可說，不推
  if n.type = 'reaction' and n.post_id is not null then
    v_reactions := private.notification_reaction_kinds(n.user_id, n.post_id, n.actor_ids);
    if cardinality(v_reactions) = 0 then
      return null;
    end if;
  end if;

  return jsonb_build_object(
    'type', n.type,
    'actor_names', to_jsonb(v_names),
    'actor_count', n.actor_count,
    'post_id', n.post_id,
    'post_kind', v_kind,
    'post_title', v_title,
    'target_cook_id', n.target_cook_id,
    'reaction_kinds', to_jsonb(v_reactions),
    'feedback_id', n.feedback_id,
    'alert_codes', to_jsonb(n.alert_codes),
    'seasonal', (
      select jsonb_build_object('year', s.year, 'month', s.month, 'source', s.source)
      from public.seasonal_cards s where s.id = n.seasonal_card_id),
    'subscriptions', v_subs
  );
end;
$$;

drop function public.my_notifications(timestamptz, uuid, integer);
create function public.my_notifications(p_before_updated_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 30) RETURNS TABLE(id uuid, type text, actor_names text[], actor_count integer, item_count integer, post_id uuid, post_kind text, post_title text, target_cook_id uuid, read_at timestamp with time zone, updated_at timestamp with time zone, reaction_kinds text[], feedback_id uuid, seasonal jsonb)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
  v_limit integer := least(greatest(coalesce(p_limit, 30), 1), 50);
begin
  return query
  select
    n.id, n.type,
    coalesce((
      select array_agg(i.display_name order by a.ord)
      from unnest(n.actor_ids) with ordinality as a(uid, ord)
      join public.user_identities i on i.user_id = a.uid
      where not private.is_blocked(v_user, a.uid) and private.can_see_identity(a.uid)
    ), '{}'),
    n.actor_count, n.item_count, n.post_id, p.kind,
    case when n.post_id is null then null else coalesce(ck.title, w.title) end,
    n.target_cook_id,
    n.read_at, n.updated_at,
    case when n.type = 'reaction' and n.post_id is not null
      then private.notification_reaction_kinds(v_user, n.post_id, n.actor_ids) end,
    n.feedback_id,
    case when s.id is not null then jsonb_build_object('year', s.year, 'month', s.month, 'source', s.source) end
  from private.visible_notifications(v_user) n
  left join public.posts p on p.id = n.post_id
  left join public.cooks ck on ck.id = n.post_id and p.kind = 'cook'
  left join public.wishes w on w.id = n.post_id and p.kind = 'wish'
  left join public.seasonal_cards s on s.id = n.seasonal_card_id
  where p_before_updated_at is null
     or (n.updated_at, n.id) < (p_before_updated_at, coalesce(p_before_id, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid))
  order by n.updated_at desc, n.id desc
  limit v_limit;
end;
$$;
revoke execute on function public.my_notifications(timestamptz, uuid, integer) from public, anon;
grant execute on function public.my_notifications(timestamptz, uuid, integer) to authenticated;

---------------------------------------------------------------------------
-- 10. 排程（UTC）：25 日台灣時間 9:00 寫草稿、1 日台灣時間 8:00 發佈
---------------------------------------------------------------------------
select cron.schedule('seasonal-draft', '0 1 25 * *', $$select private.enqueue_seasonal_draft()$$);
select cron.schedule('seasonal-publish', '0 0 1 * *', $$select private.publish_seasonal_card()$$);

-- 這一版在 25 日之後才上線時，補排這個月該寫的那一張
select private.enqueue_seasonal_draft()
where extract(day from now() at time zone 'Asia/Taipei') >= 25;
