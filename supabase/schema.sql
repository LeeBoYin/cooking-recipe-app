-- 由 pnpm db:schema 產生，不要手改；改結構要寫 migration。
-- 目前的完整結構，只給人看差異用，不會被執行。
-- 範圍：public 與 private 的全部結構與授權，加上 extension、其他 schema 上我們建的政策與觸發器、Realtime 的資料表。
-- 不含任何資料；Storage 的 bucket 設定和 pg_cron 的排程是資料列，也不在這裡，要看 migration。

--
-- Extensions
--

CREATE EXTENSION pg_cron WITH SCHEMA pg_catalog;
CREATE EXTENSION pg_jsonschema WITH SCHEMA extensions;
CREATE EXTENSION pg_net WITH SCHEMA extensions;
CREATE EXTENSION pg_stat_statements WITH SCHEMA extensions;
CREATE EXTENSION pg_trgm WITH SCHEMA extensions;
CREATE EXTENSION pgcrypto WITH SCHEMA extensions;
CREATE EXTENSION supabase_vault WITH SCHEMA vault;
CREATE EXTENSION "uuid-ossp" WITH SCHEMA extensions;

--
-- PostgreSQL database dump
--

--
-- Name: private; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA private;

--
-- Name: public; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA public;

--
-- Name: SCHEMA public; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON SCHEMA public IS 'standard public schema';

--
-- Name: admin_audit_logs_immutable(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.admin_audit_logs_immutable() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
begin
  raise exception 'admin_audit_logs_append_only' using errcode = '42501';
end;
$$;

--
-- Name: ai_budget_state(timestamp with time zone); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.ai_budget_state(p_now timestamp with time zone) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select jsonb_build_object(
    'spent_usd', s.spent,
    'budget_usd', c.ai_monthly_budget_usd,
    'ratio', case when c.ai_monthly_budget_usd > 0 then round(s.spent / c.ai_monthly_budget_usd, 4) else 1 end,
    'state', case
      when c.ai_monthly_budget_usd <= 0 or s.spent >= c.ai_monthly_budget_usd then 'exhausted'
      when s.spent >= c.ai_monthly_budget_usd * c.ai_budget_alert_ratio then 'degraded'
      else 'ok' end
  )
  from public.app_config c
  cross join lateral (
    select coalesce((select m.total_usd from public.ai_spend_monthly m
      where m.month = to_char(p_now at time zone 'utc', 'YYYY-MM') and m.scope = 'global'), 0) as spent
  ) s;
$$;

--
-- Name: ai_protection_default(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.ai_protection_default() RETURNS jsonb
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$
  select '{
    "schemaVersion": 1,
    "perMinute": 6,
    "perHour": 60,
    "fairUse": {
      "free": { "dailyUsd": 1.5, "monthlyUsd": 5 },
      "plus": { "dailyUsd": 3, "monthlyUsd": 10 }
    },
    "anomaly": {
      "rateBlockAlerts": 10,
      "repeatedInputCount": 10,
      "oversizedStreak": 10,
      "oversizedRatio": 0.95,
      "burstCalls": 20,
      "burstDevices": 3,
      "burstWindowMinutes": 10
    },
    "consoleHardCapUsd": 20
  }'::jsonb;
$$;

--
-- Name: ai_protection_valid(jsonb); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.ai_protection_valid(p jsonb) RETURNS boolean
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $_$
  select extensions.jsonb_matches_schema(
    '{
      "type": "object",
      "properties": {
        "schemaVersion": { "enum": [1] },
        "perMinute": { "type": "integer", "minimum": 1, "maximum": 600 },
        "perHour": { "type": "integer", "minimum": 1, "maximum": 6000 },
        "fairUse": {
          "type": "object",
          "properties": {
            "free": { "$ref": "#/$defs/limit" },
            "plus": { "$ref": "#/$defs/limit" }
          },
          "required": ["free", "plus"],
          "additionalProperties": false
        },
        "anomaly": {
          "type": "object",
          "properties": {
            "rateBlockAlerts": { "type": "integer", "minimum": 1, "maximum": 10000 },
            "repeatedInputCount": { "type": "integer", "minimum": 2, "maximum": 10000 },
            "oversizedStreak": { "type": "integer", "minimum": 2, "maximum": 1000 },
            "oversizedRatio": { "type": "number", "minimum": 0.5, "maximum": 1 },
            "burstCalls": { "type": "integer", "minimum": 2, "maximum": 10000 },
            "burstDevices": { "type": "integer", "minimum": 2, "maximum": 100 },
            "burstWindowMinutes": { "type": "integer", "minimum": 1, "maximum": 1440 }
          },
          "required": ["rateBlockAlerts", "repeatedInputCount", "oversizedStreak", "oversizedRatio", "burstCalls", "burstDevices", "burstWindowMinutes"],
          "additionalProperties": false
        },
        "consoleHardCapUsd": { "type": "number", "minimum": 0, "maximum": 100000 }
      },
      "required": ["schemaVersion", "perMinute", "perHour", "fairUse", "anomaly", "consoleHardCapUsd"],
      "additionalProperties": false,
      "$defs": {
        "limit": {
          "type": "object",
          "properties": {
            "dailyUsd": { "type": "number", "minimum": 0, "maximum": 100000 },
            "monthlyUsd": { "type": "number", "minimum": 0, "maximum": 100000 }
          },
          "required": ["dailyUsd", "monthlyUsd"],
          "additionalProperties": false
        }
      }
    }'::json,
    p
  )
  -- 跨欄位：每小時不低於每分鐘、每月不低於每日
  and (p ->> 'perHour')::numeric >= (p ->> 'perMinute')::numeric
  and (p #>> '{fairUse,free,monthlyUsd}')::numeric >= (p #>> '{fairUse,free,dailyUsd}')::numeric
  and (p #>> '{fairUse,plus,monthlyUsd}')::numeric >= (p #>> '{fairUse,plus,dailyUsd}')::numeric;
$_$;

--
-- Name: ai_raise_alert(uuid, text, text, jsonb, timestamp with time zone); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.ai_raise_alert(p_user uuid, p_kind text, p_dedupe text, p_detail jsonb, p_now timestamp with time zone) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO ''
    AS $$
  insert into public.ai_usage_alerts (user_id, kind, detail, dedupe_key, created_at)
    values (p_user, p_kind, coalesce(p_detail, '{}'::jsonb), p_dedupe, p_now)
    on conflict (dedupe_key) do nothing;
$$;

--
-- Name: apply_cook_photos(uuid, uuid, jsonb); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.apply_cook_photos(p_user uuid, p_cook_id uuid, p_photos jsonb) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_item record;
  v_max integer;
  v_existing public.photos;
  v_base text;
begin
  select c.max_photos_per_cook into v_max from public.app_config c;
  if jsonb_array_length(p_photos) > v_max then
    raise exception 'photo_limit_reached' using errcode = '23514', detail = format('limit %s', v_max);
  end if;
  if (select count(distinct x ->> 'id') from jsonb_array_elements(p_photos) x) <> jsonb_array_length(p_photos) then
    raise exception 'invalid_argument: photos' using errcode = '22023', detail = 'duplicate id';
  end if;

  -- 先刪再建，張數上限的觸發器才不會被舊的佔住
  delete from public.photos p
    where p.owner_type = 'cook' and p.owner_id = p_cook_id
      and p.id not in (select (x ->> 'id')::uuid from jsonb_array_elements(p_photos) x);

  for v_item in
    select (x.value ->> 'id')::uuid as id, x.ordinality - 1 as sort_order,
           nullif(btrim(x.value ->> 'caption'), '') as caption,
           (x.value ->> 'width')::integer as width, (x.value ->> 'height')::integer as height,
           (x.value ->> 'taken_at')::timestamptz as taken_at,
           x.value ? 'edit' as has_edit,
           nullif(x.value -> 'edit', 'null'::jsonb) as edit
    from jsonb_array_elements(p_photos) with ordinality x
  loop
    select * into v_existing from public.photos p where p.id = v_item.id;
    if found then
      if v_existing.owner_type <> 'cook' or v_existing.owner_id <> p_cook_id or v_existing.user_id <> p_user then
        raise exception 'photo_id_taken' using errcode = '23505';
      end if;
      -- edit：沒有這個鍵是不動（舊版 App 不認得它，不能蓋掉），null 是清掉
      update public.photos set sort_order = v_item.sort_order, caption = v_item.caption,
        edit = case when v_item.has_edit then v_item.edit else edit end
        where id = v_item.id;
    else
      v_base := 'users/' || p_user || '/' || v_item.id;
      insert into public.photos (id, user_id, owner_type, owner_id, sort_order, caption,
                                 storage_path, feed_path, thumb_path, width, height, taken_at, edit)
        values (v_item.id, p_user, 'cook', p_cook_id, v_item.sort_order, v_item.caption,
                v_base || '.webp', v_base || '_feed.webp', v_base || '_thumb.webp',
                v_item.width, v_item.height, v_item.taken_at, v_item.edit);
    end if;
  end loop;
end;
$$;

--
-- Name: apply_cook_sources(uuid, jsonb); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.apply_cook_sources(p_cook_id uuid, p_sources jsonb) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid;
  v_status text;
  v_ids uuid[];
  v_uses uuid[];
  v_cont uuid[];
  v_new uuid;
begin
  if exists (select 1 from jsonb_array_elements(p_sources) x where x ->> 'kind' not in ('ancestor', 'uses', 'continue')) then
    raise exception 'source_kind_not_supported' using errcode = '22023';
  end if;
  select c.user_id, c.status into v_user, v_status from public.cooks c where c.id = p_cook_id;

  select coalesce(array_agg(distinct (x ->> 'ancestor_id')::uuid), '{}') into v_ids
    from jsonb_array_elements(p_sources) x where x ->> 'kind' = 'ancestor';
  if (select count(*) from public.ancestors a where a.id = any (v_ids)) <> cardinality(v_ids) then
    raise exception 'ancestor_not_found' using errcode = 'P0002';
  end if;

  select coalesce(array_agg((x ->> 'source_cook_id')::uuid), '{}') into v_uses
    from jsonb_array_elements(p_sources) x where x ->> 'kind' = 'uses';
  if exists (select 1 from jsonb_array_elements(p_sources) x where x ->> 'kind' in ('uses', 'continue') and x ->> 'source_cook_id' is null) then
    raise exception 'source_invalid' using errcode = '23514', detail = 'not_found';
  end if;
  if cardinality(v_uses) <> (select count(distinct u) from unnest(v_uses) u) then
    raise exception 'source_invalid' using errcode = '23514', detail = 'duplicate';
  end if;
  if cardinality(v_uses) > 5 then
    raise exception 'source_invalid' using errcode = '23514', detail = 'too_many';
  end if;
  if p_cook_id = any (v_uses) then
    raise exception 'source_invalid' using errcode = '23514', detail = 'self';
  end if;
  for v_new in
    select u from unnest(v_uses) u
    where not exists (select 1 from public.cook_sources s where s.cook_id = p_cook_id and s.kind = 'uses' and s.source_cook_id = u)
  loop
    -- 新加的只收自己已發佈的紀錄（以前挑過的朋友的紀錄不在這裡檢查，照舊保留）
    if not exists (
      select 1 from public.cooks u
      where u.id = v_new and u.status = 'published'
        and u.deleted_at is null and u.purged_at is null
        and u.user_id = v_user
    ) then
      raise exception 'source_invalid' using errcode = '23514', detail = 'not_found';
    end if;
  end loop;

  -- 接著做：只有草稿能改；最多一個，不能是自己的
  if v_status = 'draft' then
    select coalesce(array_agg((x ->> 'source_cook_id')::uuid), '{}') into v_cont
      from jsonb_array_elements(p_sources) x where x ->> 'kind' = 'continue';
    if cardinality(v_cont) > 1 then
      raise exception 'source_invalid' using errcode = '23514', detail = 'too_many';
    end if;
    for v_new in
      select u from unnest(v_cont) u
      where not exists (select 1 from public.cook_sources s where s.cook_id = p_cook_id and s.kind = 'continue' and s.source_cook_id = u)
    loop
      if exists (select 1 from public.cooks u where u.id = v_new and u.user_id = v_user) then
        raise exception 'source_invalid' using errcode = '23514', detail = 'self';
      end if;
      if not exists (
        select 1 from public.cooks u
        where u.id = v_new and u.status = 'published'
          and u.deleted_at is null and u.purged_at is null
          and private.can_view_cook(v_user, u.id)
      ) then
        raise exception 'source_invalid' using errcode = '23514', detail = 'not_found';
      end if;
    end loop;
    delete from public.cook_sources s
      where s.cook_id = p_cook_id and s.kind = 'continue' and (s.source_cook_id is null or s.source_cook_id <> all (v_cont));
    insert into public.cook_sources (cook_id, kind, source_cook_id)
      select p_cook_id, 'continue', u from unnest(v_cont) u
      where not exists (select 1 from public.cook_sources s where s.cook_id = p_cook_id and s.kind = 'continue');
  end if;

  delete from public.cook_sources s
    where s.cook_id = p_cook_id and (
      (s.kind = 'ancestor' and s.ancestor_id <> all (v_ids))
      or (s.kind = 'uses' and (s.source_cook_id is null or s.source_cook_id <> all (v_uses))));
  insert into public.cook_sources (cook_id, kind, ancestor_id)
    select p_cook_id, 'ancestor', a from unnest(v_ids) a
    on conflict (cook_id, ancestor_id) do nothing;
  insert into public.cook_sources (cook_id, kind, source_cook_id)
    select p_cook_id, 'uses', u from unnest(v_uses) u
    on conflict (cook_id, source_cook_id) where kind = 'uses' do nothing;
end;
$$;

--
-- Name: assert_admin(uuid); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.assert_admin(p_admin uuid) RETURNS void
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if p_admin is null or not exists (
    select 1 from public.user_profiles p
    where p.user_id = p_admin and p.status = 'active' and p.role = 'system_admin'
  ) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
end;
$$;

--
-- Name: assert_invite_capacity(uuid); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.assert_invite_capacity(p_except_invite uuid DEFAULT NULL::uuid) RETURNS void
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if (select count(*) from public.user_profiles)
     + (select count(*) from public.invites i
         where i.status = 'pending' and i.expires_at > now() and i.id is distinct from p_except_invite)
     >= (select c.max_users from public.app_config c) then
    raise exception 'invite_capacity' using errcode = '53400';
  end if;
end;
$$;

--
-- Name: assert_json_matches(text, json, jsonb); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.assert_json_matches(p_name text, p_schema json, p_value jsonb) RETURNS void
    LANGUAGE plpgsql STABLE
    SET search_path TO ''
    AS $$
begin
  if not extensions.jsonb_matches_schema(p_schema, p_value) then
    raise exception 'invalid_argument: %', p_name using errcode = '22023';
  end if;
end;
$$;

--
-- Name: assert_text_limit(text, text); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.assert_text_limit(p_key text, p_value text) RETURNS void
    LANGUAGE plpgsql STABLE
    SET search_path TO ''
    AS $$
declare
  v_limit integer;
  v_length integer;
begin
  if p_value is null then
    return;
  end if;
  select (c.text_limits ->> p_key)::integer into v_limit from public.app_config c;
  v_length := char_length(p_value);
  if v_length > v_limit then
    raise exception 'text_too_long: %', p_key using errcode = '22001',
      detail = format('limit %s, over %s', v_limit, v_length - v_limit);
  end if;
end;
$$;

--
-- Name: audit_admin(uuid, text, text, text, jsonb); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.audit_admin(p_admin uuid, p_action text, p_target_type text, p_target_id text, p_detail jsonb DEFAULT '{}'::jsonb) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO ''
    AS $$
  insert into public.admin_audit_logs (admin_user_id, action, target_type, target_id, detail)
    values (p_admin, p_action, p_target_type, p_target_id, coalesce(p_detail, '{}'::jsonb));
$$;

--
-- Name: avatar_map(uuid[]); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.avatar_map(p_user_ids uuid[]) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select coalesce(jsonb_object_agg(u.id::text, (
    select p.thumb_path
    from public.photos p
    where p.owner_type = 'avatar' and p.user_id = u.id
      and (private.can_see_identity(u.id) or private.is_my_invitee(u.id))
  )), '{}'::jsonb)
  from (select distinct x as id from unnest((coalesce(p_user_ids, '{}'))[1:300]) x where x is not null) u;
$$;

--
-- Name: befriend_from_invite(uuid, uuid); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.befriend_from_invite(p_inviter uuid, p_user uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_low uuid := least(p_inviter, p_user);
  v_high uuid := greatest(p_inviter, p_user);
  v_status text;
begin
  if p_inviter is null or p_user is null or p_inviter = p_user or private.is_blocked(p_inviter, p_user) then
    return false;
  end if;
  select f.status into v_status from public.friendships f
    where f.user_low_id = v_low and f.user_high_id = v_high for update;
  if v_status = 'accepted' then
    return false;
  elsif v_status = 'pending' then
    update public.friendships f set status = 'accepted', accepted_at = now(), via = 'invite'
      where f.user_low_id = v_low and f.user_high_id = v_high;
  else
    insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at)
      values (v_low, v_high, 'accepted', p_inviter, 'invite', now());
  end if;
  insert into public.notifications (user_id, type, actor_ids) values (p_inviter, 'invitee_joined', array[p_user]);
  return true;
end;
$$;

--
-- Name: body_excerpt(text); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.body_excerpt(p_body text) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$
  select nullif(btrim(left(btrim(regexp_replace(
    regexp_replace(coalesce(p_body, ''), '(^|[\r\n])(-|[0-9]{1,3}\.)[ \t]+', '\1', 'g'),
    '\s+', ' ', 'g')), 120)), '');
$$;

--
-- Name: calendar_holidays(date, date); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.calendar_holidays(p_from date, p_to date) RETURNS TABLE(holiday_id text, date date, solar_term_at text)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  with h as (
    select x ->> 'id' as id, x -> 'date' as rule
    from public.dict_calendar c, jsonb_array_elements(c.data -> 'holidays') x
  ),
  hit as (
    select h.id, d.date, d.solar_term_at
    from h join public.calendar_days d on d.solar_term = h.rule ->> 'term'
    where h.rule ->> 'type' = 'solar_term'
    union all
    -- offsetDays：除夕是正月初一的前一天，可能落在前一個月
    select h.id, d.date + coalesce((h.rule ->> 'offsetDays')::integer, 0), null
    from h join public.calendar_days d
      on d.lunar_month = (h.rule ->> 'month')::integer and d.lunar_day = (h.rule ->> 'day')::integer and not d.lunar_leap
    where h.rule ->> 'type' = 'lunar'
    union all
    select h.id, g.day::date, null
    from h cross join generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') g(day)
    where extract(month from g.day) = (h.rule ->> 'month')::integer
      and (
        (h.rule ->> 'type' = 'fixed' and extract(day from g.day) = (h.rule ->> 'day')::integer)
        or (h.rule ->> 'type' = 'nth_weekday'
          and extract(dow from g.day) = (h.rule ->> 'weekday')::integer
          and ceil(extract(day from g.day) / 7.0) = (h.rule ->> 'n')::integer)
      )
  )
  select hit.id, hit.date, hit.solar_term_at from hit
  where hit.date between p_from and p_to
  order by hit.date, hit.id;
$$;

--
-- Name: calendar_long_weekends(date, date); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.calendar_long_weekends(p_from date, p_to date) RETURNS TABLE(start_date date, end_date date, notes text[])
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  with off as (
    select d.date, d.note, d.date - (row_number() over (order by d.date))::integer as run
    from public.calendar_days d
    where d.day_off and d.date between p_from - 20 and p_to + 20
  )
  select min(o.date), max(o.date), coalesce((
    select array_agg(n.note order by n.first_date)
    from (select o2.note, min(o2.date) as first_date from off o2 where o2.run = o.run and o2.note is not null group by o2.note) n
  ), '{}')
  from off o
  group by o.run
  having count(*) >= 3 and max(o.date) >= p_from and min(o.date) <= p_to
  order by 1;
$$;

--
-- Name: calendar_missing(timestamp with time zone); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.calendar_missing(p_now timestamp with time zone DEFAULT now()) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select extract(month from p_now at time zone 'Asia/Taipei') = 12
    and not exists (
      select 1 from public.calendar_days c
      where c.day_off is not null
        and extract(year from c.date) = extract(year from p_now at time zone 'Asia/Taipei') + 1);
$$;

--
-- Name: calendar_valid(jsonb); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.calendar_valid(p jsonb) RETURNS boolean
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $_$
  select extensions.jsonb_matches_schema(
    '{
      "type": "object",
      "properties": {
        "schemaVersion": { "enum": [1] },
        "seasons": {
          "type": "array", "minItems": 4, "maxItems": 4,
          "items": {
            "type": "object",
            "properties": {
              "key": { "enum": ["spring", "summer", "autumn", "winter"] },
              "months": { "$ref": "#/$defs/months" }
            },
            "required": ["key", "months"],
            "additionalProperties": false
          }
        },
        "holidays": {
          "type": "array",
          "items": {
            "type": "object",
            "properties": {
              "id": { "type": "string", "pattern": "^[a-z0-9]+(-[a-z0-9]+)*$" },
              "name": { "$ref": "#/$defs/text" },
              "date": {
                "oneOf": [
                  {
                    "type": "object",
                    "properties": { "type": { "const": "fixed" }, "month": { "$ref": "#/$defs/month" }, "day": { "type": "integer", "minimum": 1, "maximum": 31 } },
                    "required": ["type", "month", "day"], "additionalProperties": false
                  },
                  {
                    "type": "object",
                    "properties": { "type": { "const": "nth_weekday" }, "month": { "$ref": "#/$defs/month" }, "weekday": { "type": "integer", "minimum": 0, "maximum": 6 }, "n": { "type": "integer", "minimum": 1, "maximum": 5 } },
                    "required": ["type", "month", "weekday", "n"], "additionalProperties": false
                  },
                  {
                    "type": "object",
                    "properties": { "type": { "const": "lunar" }, "month": { "$ref": "#/$defs/month" }, "day": { "type": "integer", "minimum": 1, "maximum": 30 }, "offsetDays": { "type": "integer", "minimum": -30, "maximum": 30 } },
                    "required": ["type", "month", "day"], "additionalProperties": false
                  },
                  {
                    "type": "object",
                    "properties": {
                      "type": { "const": "solar_term" },
                      "term": { "enum": ["小寒", "大寒", "立春", "雨水", "驚蟄", "春分", "清明", "穀雨", "立夏", "小滿", "芒種", "夏至", "小暑", "大暑", "立秋", "處暑", "白露", "秋分", "寒露", "霜降", "立冬", "小雪", "大雪", "冬至"] }
                    },
                    "required": ["type", "term"], "additionalProperties": false
                  }
                ]
              },
              "summary": { "$ref": "#/$defs/text" },
              "dishIds": { "type": "array", "uniqueItems": true, "items": { "type": "string" } }
            },
            "required": ["id", "name", "date", "summary", "dishIds"],
            "additionalProperties": false
          }
        },
        "greetings": { "type": "array", "minItems": 12, "maxItems": 12, "items": { "type": "string", "pattern": "\\S", "maxLength": 40 } },
        "items": {
          "type": "array",
          "items": {
            "type": "object",
            "properties": {
              "name": { "$ref": "#/$defs/text" },
              "group": { "enum": ["vegetable", "fruit", "seafood"] },
              "months": { "$ref": "#/$defs/months" },
              "origin": { "$ref": "#/$defs/text" },
              "note": { "$ref": "#/$defs/text" },
              "ingredientId": { "type": "string" }
            },
            "required": ["name", "group", "months", "note"],
            "additionalProperties": false
          }
        }
      },
      "required": ["schemaVersion", "seasons", "holidays", "items"],
      "additionalProperties": false,
      "$defs": {
        "text": { "type": "string", "pattern": "\\S" },
        "month": { "type": "integer", "minimum": 1, "maximum": 12 },
        "months": { "type": "array", "minItems": 1, "uniqueItems": true, "items": { "$ref": "#/$defs/month" } }
      }
    }'::json,
    p
  );
$_$;

--
-- Name: call_push(jsonb); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.call_push(p_body jsonb) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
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

--
-- Name: can_access_photo_path(text, boolean); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.can_access_photo_path(p_name text, p_write boolean) RETURNS boolean
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $_$
declare
  v_uuid constant text := '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
  v_user text := split_part(p_name, '/', 2);
  v_is_avatar boolean := split_part(p_name, '/', 3) = 'avatar';
  v_file text := split_part(p_name, '/', 3);
begin
  if split_part(p_name, '/', 1) <> 'users' or v_user !~ ('^' || v_uuid || '$') then
    return false;
  end if;
  if v_is_avatar then
    -- users/{userId}/avatar/{照片ID}.webp：只有一個尺寸，沒有後綴
    if split_part(p_name, '/', 4) !~ ('^' || v_uuid || '\.webp$') or split_part(p_name, '/', 5) <> '' then
      return false;
    end if;
  elsif v_file !~ ('^' || v_uuid || '(_feed|_thumb)?\.webp$') or split_part(p_name, '/', 4) <> '' then
    return false;
  end if;
  if p_write then
    return private.is_active_user() and v_user::uuid = (select auth.uid());
  end if;
  return v_user::uuid = (select auth.uid())
    or (v_is_avatar and (private.can_see_identity(v_user::uuid) or private.is_my_invitee(v_user::uuid)))
    or (not v_is_avatar and exists (
      select 1 from public.photos p
      where p.id = substring(v_file from '^' || v_uuid)::uuid
        and p.user_id = v_user::uuid
        and p.owner_type = 'cook'
        and private.can_view_cook((select auth.uid()), p.owner_id)
    ));
end;
$_$;

--
-- Name: can_open_person(uuid, uuid); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.can_open_person(p_viewer uuid, p_user uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select private.is_friend(p_viewer, p_user)
    and not private.is_blocked(p_viewer, p_user)
    and exists (select 1 from public.user_profiles p where p.user_id = p_user and p.status = 'active');
$$;

--
-- Name: can_see_identity(uuid); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.can_see_identity(p_user_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select private.identity_level((select auth.uid()), p_user_id) <> 'anonymous'
    or (
      not private.is_blocked((select auth.uid()), p_user_id)
      and (
        exists (
          select 1 from public.comments cm
          where cm.user_id = p_user_id and cm.deleted_at is null
            and private.can_view_post((select auth.uid()), cm.post_id)
        )
        or exists (
          select 1 from public.friendships f
          where f.status = 'pending'
            and f.user_low_id = least((select auth.uid()), p_user_id)
            and f.user_high_id = greatest((select auth.uid()), p_user_id)
        )
        or exists (
          select 1 from public.friend_request_waiting w
          where w.requester_id = (select auth.uid()) and w.target_id = p_user_id and w.expires_at > now()
        )
      )
    );
$$;

--
-- Name: can_upload_feedback(text); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.can_upload_feedback(p_name text) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $_$
  select private.is_active_user()
    and p_name ~ '^users/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}/[1-3]\.webp$'
    and split_part(p_name, '/', 2) = (select auth.uid())::text;
$_$;

--
-- Name: can_upload_share_preview(text); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.can_upload_share_preview(p_name text) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $_$
  select private.is_active_user()
    and p_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.jpg$'
    and split_part(p_name, '/', 1) = (select auth.uid())::text;
$_$;

--
-- Name: can_view_ancestor(uuid); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.can_view_ancestor(p_ancestor_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select exists (
    select 1 from public.cook_sources s
    where s.ancestor_id = p_ancestor_id and private.can_view_cook((select auth.uid()), s.cook_id)
  ) or exists (
    select 1 from public.wishes w
    where w.ancestor_id = p_ancestor_id
      and (w.user_id = (select auth.uid()) or private.can_view_post((select auth.uid()), w.id))
  );
$$;

--
-- Name: can_view_comment(uuid, uuid); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.can_view_comment(p_user uuid, p_comment_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select exists (
    select 1 from public.comments c
    join public.posts p on p.id = c.post_id and p.deleted_at is null
    where c.id = p_comment_id
      and c.deleted_at is null
      and private.can_view_post(p_user, c.post_id)
      and not private.is_blocked(p_user, c.user_id)
  );
$$;

--
-- Name: can_view_cook(uuid, uuid); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.can_view_cook(p_viewer uuid, p_cook_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select p_viewer is not null and exists (
    select 1
    from public.cooks c
    left join public.versions v on v.id = c.version_id
    where c.id = p_cook_id
      and (
        c.user_id = p_viewer
        or (
          c.status = 'published'
          and c.visibility = 'friends'
          and c.deleted_at is null
          and c.purged_at is null
          and c.user_id is not null
          and not private.is_blocked(p_viewer, c.user_id)
          and (
            private.is_friend(p_viewer, c.user_id)
            or v.venue_user_id = p_viewer
            or private.is_friend(p_viewer, v.venue_user_id)
          )
        )
      )
  );
$$;

--
-- Name: is_uuid_v7(uuid); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.is_uuid_v7(id uuid) RETURNS boolean
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$
  select substr(id::text, 15, 1) = '7';
$$;

--
-- Name: uuid_v7(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.uuid_v7() RETURNS uuid
    LANGUAGE sql
    SET search_path TO ''
    AS $$
  select encode(
    set_bit(
      set_bit(
        overlay(
          uuid_send(gen_random_uuid())
          placing substring(int8send((extract(epoch from clock_timestamp()) * 1000)::bigint) from 3)
          from 1 for 6
        ),
        52, 1
      ),
      53, 1
    ),
    'hex'
  )::uuid;
$$;

--
-- Name: notifications; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.notifications (
    id uuid DEFAULT private.uuid_v7() NOT NULL,
    user_id uuid NOT NULL,
    type text NOT NULL,
    actor_ids uuid[] DEFAULT '{}'::uuid[] NOT NULL,
    actor_count integer DEFAULT 1 NOT NULL,
    item_count integer DEFAULT 1 NOT NULL,
    post_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    read_at timestamp with time zone,
    target_cook_id uuid,
    push_due_at timestamp with time zone,
    feedback_id uuid,
    alert_codes text[],
    seasonal_card_id uuid,
    CONSTRAINT notifications_actor_count_check CHECK ((actor_count >= 0)),
    CONSTRAINT notifications_actor_ids_check CHECK ((cardinality(actor_ids) <= 3)),
    CONSTRAINT notifications_alert_codes_check CHECK ((((type = 'system_alert'::text) = (alert_codes IS NOT NULL)) AND ((alert_codes IS NULL) OR (((cardinality(alert_codes) >= 1) AND (cardinality(alert_codes) <= 10)) AND (alert_codes <@ ARRAY['errors_spike'::text, 'new_critical'::text, 'cron_failed'::text, 'maintenance_missing'::text, 'weekly_missing'::text, 'backup_stale'::text, 'data_mismatch'::text, 'calendar_missing'::text]))))),
    CONSTRAINT notifications_id_check CHECK (private.is_uuid_v7(id)),
    CONSTRAINT notifications_item_count_check CHECK ((item_count >= 1)),
    CONSTRAINT notifications_seasonal_card_check CHECK (((type = 'seasonal_draft'::text) = (seasonal_card_id IS NOT NULL))),
    CONSTRAINT notifications_type_check CHECK ((type = ANY (ARRAY['wish_your_cook'::text, 'continued_your_cook'::text, 'comment'::text, 'comment_reply'::text, 'thread_reply'::text, 'reaction'::text, 'comment_reaction'::text, 'invitee_joined'::text, 'friend_request'::text, 'try_later_your_cook'::text, 'adopted_your_cook'::text, 'look_invite'::text, 'feedback_reply'::text, 'system_alert'::text, 'seasonal_draft'::text, 'join_request'::text, 'first_share'::text])))
);

--
-- Name: can_view_notification(uuid, public.notifications); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.can_view_notification(p_user uuid, n public.notifications) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select (n.post_id is null or private.can_view_post(p_user, n.post_id))
    and (n.target_cook_id is null or private.can_view_cook(p_user, n.target_cook_id))
    and (
      cardinality(n.actor_ids) = 0
      or exists (select 1 from unnest(n.actor_ids) a where not private.is_blocked(p_user, a))
    );
$$;

--
-- Name: can_view_post(uuid, uuid); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.can_view_post(p_viewer uuid, p_post_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select p_viewer is not null and exists (
    select 1 from public.posts p
    where p.id = p_post_id
      and (
        (p.kind = 'cook' and private.can_view_cook(p_viewer, p.id))
        or (p.kind = 'wish' and exists (
          select 1 from public.wishes w
          where w.id = p.id
            and (
              w.user_id = p_viewer
              or (
                w.shared_to_feed
                and w.deleted_at is null
                and not private.is_blocked(p_viewer, w.user_id)
                and private.is_friend(p_viewer, w.user_id)
              )
            )
        ))
        or (
          p.kind = 'member_joined'
          and p.deleted_at is null
          and p.visibility = 'friends'
          and p.author_id is not null
          and p.venue_user_id is not null
          and not private.is_blocked(p_viewer, p.author_id)
          and not private.is_blocked(p_viewer, p.venue_user_id)
          and (
            p_viewer in (p.author_id, p.venue_user_id)
            or private.is_friend(p_viewer, p.venue_user_id)
          )
        )
        or (
          p.kind = 'seasonal'
          and p.deleted_at is null
          and exists (
            select 1 from public.user_profiles u
            where u.user_id = p_viewer and u.status = 'active'
          )
        )
      )
  );
$$;

--
-- Name: can_view_version(uuid, uuid); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.can_view_version(p_viewer uuid, p_version_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select p_viewer is not null and (
    exists (select 1 from public.versions v where v.id = p_version_id and v.user_id = p_viewer)
    or exists (
      select 1 from public.cooks c
      where c.version_id = p_version_id and c.status = 'published'
        and private.can_view_cook(p_viewer, c.id)
    )
  );
$$;

--
-- Name: card_item_thumb(uuid, uuid[]); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.card_item_thumb(p_cook uuid, p_ancestors uuid[], OUT path text, OUT url text) RETURNS record
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select ph.thumb_path, case when ph.thumb_path is null then (
    select a.thumbnail_url from public.ancestors a
    where a.id = any (p_ancestors) and a.thumbnail_url is not null order by a.id limit 1
  ) end
  from (select 1) one
  left join lateral (
    select x.thumb_path from public.photos x
    where x.owner_type = 'cook' and x.owner_id = p_cook
    order by x.sort_order limit 1
  ) ph on true;
$$;

--
-- Name: check_cook_uses(uuid); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.check_cook_uses(p_cook_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_cook public.cooks;
begin
  select * into v_cook from public.cooks c where c.id = p_cook_id;
  if (select count(*) from public.cook_sources s where s.cook_id = p_cook_id and s.kind = 'uses') > 5 then
    raise exception 'source_invalid' using errcode = '23514', detail = 'too_many';
  end if;
  if exists (
    select 1 from public.cook_sources s join public.cooks u on u.id = s.source_cook_id
    where s.cook_id = p_cook_id and s.kind = 'uses'
      and u.deleted_at is null and u.purged_at is null
      and u.id = v_cook.id
  ) then
    raise exception 'source_invalid' using errcode = '23514', detail = 'not_found';
  end if;
  if exists (
    select 1 from public.cook_sources s join public.cooks u on u.id = s.source_cook_id
    where s.cook_id = p_cook_id and s.kind = 'uses'
      and u.deleted_at is null and u.purged_at is null
      and u.cooked_on > v_cook.cooked_on
  ) then
    raise exception 'source_invalid' using errcode = '23514', detail = 'too_late';
  end if;
  -- 不能繞成環：從這一筆用了的來源一層一層往下找（最多 10 層），找回這一筆就擋（同一天做的兩筆互相用也算）
  if exists (
    with recursive chain (cook_id, depth) as (
      select s.source_cook_id, 1 from public.cook_sources s
        where s.cook_id = p_cook_id and s.kind = 'uses' and s.source_cook_id is not null
      union all
      select s.source_cook_id, c.depth + 1 from chain c
        join public.cook_sources s on s.cook_id = c.cook_id and s.kind = 'uses' and s.source_cook_id is not null
        where c.depth < 10
    )
    select 1 from chain where cook_id = p_cook_id
  ) then
    raise exception 'source_invalid' using errcode = '23514', detail = 'cycle';
  end if;
end;
$$;

--
-- Name: check_text_limit(text, text, integer); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.check_text_limit(p_field text, p_value text, p_limit integer) RETURNS void
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO ''
    AS $$
begin
  if p_value is not null and char_length(p_value) > p_limit then
    raise exception 'text_too_long:%:%:%', p_field, p_limit, char_length(p_value) - p_limit
      using errcode = '22001';
  end if;
end;
$$;

--
-- Name: clean_dish_title(text); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.clean_dish_title(p_title text) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$
  select regexp_replace(private.normalize_term(coalesce(p_title, '')), '[^[:alnum:]]', '', 'g');
$$;

--
-- Name: clean_subtitle(text); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.clean_subtitle(p_value text) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$
  select nullif(btrim(regexp_replace(coalesce(p_value, ''), '\s*[\r\n]+\s*', ' ', 'g')), '');
$$;

--
-- Name: clean_wish_collection_name(text); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.clean_wish_collection_name(p_name text) RETURNS text
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO ''
    AS $$
declare
  v_name text := btrim(coalesce(p_name, ''));
begin
  if v_name = '' then
    raise exception 'invalid_argument: name' using errcode = '22023';
  end if;
  return v_name;
end;
$$;

--
-- Name: clear_friend_request_waiting(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.clear_friend_request_waiting() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if tg_table_name = 'blocks' then
    delete from public.friend_request_waiting w
      where (w.requester_id = new.user_id and w.target_id = new.blocked_user_id)
         or (w.requester_id = new.blocked_user_id and w.target_id = new.user_id);
  elsif new.status = 'accepted' then
    delete from public.friend_request_waiting w
      where (w.requester_id = new.user_low_id and w.target_id = new.user_high_id)
         or (w.requester_id = new.user_high_id and w.target_id = new.user_low_id);
  else
    delete from public.friend_request_waiting w
      where w.target_id = new.requested_by
        and w.requester_id = case when new.requested_by = new.user_low_id then new.user_high_id else new.user_low_id end;
  end if;
  return null;
end;
$$;

--
-- Name: comments_before_write(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.comments_before_write() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform private.assert_text_limit('comment', new.text);
  if new.parent_comment_id is not null
     and (tg_op = 'INSERT' or new.parent_comment_id is distinct from old.parent_comment_id)
     and not exists (
       select 1 from public.comments p
       where p.id = new.parent_comment_id and p.post_id = new.post_id and p.parent_comment_id is null
     ) then
    raise exception 'comment_reply_invalid' using errcode = '23514';
  end if;
  return new;
end;
$$;

--
-- Name: consume_friend_code_lookup(uuid); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.consume_friend_code_lookup(p_user uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  delete from public.friend_code_lookups l where l.created_at < now() - interval '1 day';
  -- 同一個人同時查時排隊，免得一起通過
  perform pg_advisory_xact_lock(hashtextextended('friend_code_lookup:' || p_user::text, 0));
  if (select count(*) from public.friend_code_lookups l
      where l.user_id = p_user and l.created_at > now() - interval '1 hour') >= 20 then
    return false;
  end if;
  insert into public.friend_code_lookups (user_id) values (p_user);
  return true;
end;
$$;

--
-- Name: continued_moment(uuid, uuid); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.continued_moment(p_user uuid, p_source_cook_id uuid) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select jsonb_build_object(
    'kind', 'continued',
    'friend_id', c.user_id,
    'friend_name', private.moment_name(p_user, c.user_id),
    'thumb_path', private.moment_cover(c.id)
  )
  from public.cooks c
  where c.id = p_source_cook_id;
$$;

--
-- Name: cook_friend_cooked(uuid, uuid[]); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.cook_friend_cooked(p_viewer uuid, p_cook_ids uuid[]) RETURNS TABLE(cook_id uuid, friend_count integer, names text[], user_ids uuid[])
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  with per as (
    select e.cook_id, e.friend_id, max(e.on_date) as last_on
    from private.cook_friend_entries(p_viewer, p_cook_ids) e
    group by e.cook_id, e.friend_id
  )
  select p.cook_id,
    count(*)::integer,
    (array_agg(i.display_name order by p.last_on desc, p.friend_id) filter (where i.display_name is not null))[1:2],
    (array_agg(p.friend_id order by p.last_on desc, p.friend_id) filter (where i.display_name is not null))[1:3]
  from per p
  left join public.user_identities i on i.user_id = p.friend_id
  group by p.cook_id;
$$;

--
-- Name: cook_friend_entries(uuid, uuid[]); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.cook_friend_entries(p_viewer uuid, p_cook_ids uuid[]) RETURNS TABLE(cook_id uuid, friend_id uuid, entry_id uuid, on_date date)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  -- 直接好友（不含封鎖）。好友的紀錄看不看得到 = 已發佈、可見範圍是好友、沒刪除，和 can_view_cook 對好友的判斷相同；
  -- 這裡直接寫條件，不對每一筆呼叫函式（一頁 20 張卡 × 50 位好友時，逐筆呼叫是主要的時間）
  with fr as materialized (
    select f.id from private.friend_ids(p_viewer) f(id) where not private.is_blocked(p_viewer, f.id)
  ),
  fc as (
    select c.id, c.user_id
    from public.cooks c
    where c.id = any(p_cook_ids) and c.user_id is distinct from p_viewer
  ),
  -- 這張卡接著做的來源：那位作者已經寫在頭像列，不再列
  src as (
    select s.cook_id, sc.user_id
    from public.cook_sources s
    join public.cooks sc on sc.id = s.source_cook_id
    where s.cook_id = any(p_cook_ids) and s.kind = 'continue'
  ),
  cand as (
    select p.cook_id as card_id, c.id as entry_id, c.user_id as friend_id, c.cooked_on
    from private.match_pairs(
      array(select m from private.match_items m join fc on fc.id = m.cook_id),
      array(select fr.id from fr)
    ) p
    join public.cooks c on c.id = p.other_cook_id
    where c.user_id in (select fr.id from fr)
  )
  select cand.card_id, cand.friend_id, cand.entry_id, cand.cooked_on
  from cand
  join public.cooks c on c.id = cand.entry_id
  join fc on fc.id = cand.card_id
  where c.status = 'published' and c.deleted_at is null and c.purged_at is null
    and cand.friend_id <> fc.user_id
    and c.visibility = 'friends'
    and not exists (select 1 from src where src.cook_id = cand.card_id and src.user_id = cand.friend_id);
$$;

--
-- Name: cook_is_referenced(uuid); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.cook_is_referenced(p_cook_id uuid) RETURNS boolean
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  select exists (select 1 from public.wishes w where w.source_cook_id = p_cook_id)
      or exists (select 1 from public.versions v where v.continued_from_cook_id = p_cook_id)
      or exists (
        select 1 from public.cook_sources s
        where s.source_cook_id = p_cook_id and s.kind in ('continue', 'adopt')
      );
$$;

--
-- Name: cook_my_cooked(uuid, uuid[]); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.cook_my_cooked(p_viewer uuid, p_cook_ids uuid[]) RETURNS TABLE(cook_id uuid, relation text, last_kind text, last_id uuid, last_on date, multiple boolean)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  with e as materialized (
    select * from private.cook_my_entries(p_viewer, p_cook_ids)
  ),
  rel as (
    select e.cook_id,
      case
        when bool_or(e.relation = 'from_mine') then 'from_mine'
        when bool_or(e.relation = 'from_this') then 'from_this'
        else 'same_dish'
      end as relation
    from e
    group by e.cook_id
  ),
  uniq as (
    select distinct e.cook_id, e.entry_kind, e.entry_id, e.on_date from e
  ),
  latest as (
    select distinct on (u.cook_id) u.cook_id, u.entry_kind, u.entry_id, u.on_date
    from uniq u
    order by u.cook_id, u.on_date desc, u.entry_id desc
  ),
  n as (
    select u.cook_id, count(*) as n from uniq u group by u.cook_id
  )
  select l.cook_id, r.relation, l.entry_kind, l.entry_id, l.on_date, n.n > 1
  from latest l
  join rel r on r.cook_id = l.cook_id
  join n on n.cook_id = l.cook_id;
$$;

--
-- Name: cook_my_entries(uuid, uuid[]); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.cook_my_entries(p_viewer uuid, p_cook_ids uuid[]) RETURNS TABLE(cook_id uuid, relation text, entry_kind text, entry_id uuid, on_date date)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  with fc as (
    select c.id from public.cooks c
    where c.id = any(p_cook_ids) and c.user_id <> p_viewer
  ),
  my as (
    select m.id, m.cooked_on
    from public.cooks m
    where m.user_id = p_viewer and m.status = 'published' and m.deleted_at is null and m.purged_at is null
  ),
  pair as materialized (
    select p.* from private.match_pairs(
      array(select m from private.match_items m join fc on fc.id = m.cook_id), array[p_viewer]
    ) p
  )
  -- 同一道菜
  select p.cook_id, 'same_dish', 'cook', my.id, my.cooked_on
  from pair p join my on my.id = p.other_cook_id
  union all
  -- 我接著這筆做
  select fc.id, 'from_this', 'cook', my.id, my.cooked_on
  from fc
  join public.cook_sources s on s.source_cook_id = fc.id and s.kind = 'continue'
  join my on my.id = s.cook_id
  union all
  -- 這筆接著我的做
  select fc.id, 'from_mine', 'cook', my.id, my.cooked_on
  from fc
  join public.cook_sources s on s.cook_id = fc.id and s.kind = 'continue'
  join my on my.id = s.source_cook_id
  union all
  -- 做過了的想做：寫出的紀錄還在就算那筆紀錄，否則是只標成做過了的想做
  select
    fc.id,
    case when w.source_cook_id = fc.id then 'from_this' else 'same_dish' end,
    case when ck.id is not null then 'cook' else 'wish' end,
    coalesce(ck.id, w.id),
    case when ck.id is not null then ck.cooked_on else (w.done_at at time zone 'Asia/Taipei')::date end
  from fc
  join public.wishes w on w.user_id = p_viewer and w.deleted_at is null
  left join public.cooks ck on ck.id = w.cooked_cook_id and ck.user_id = p_viewer
    and ck.status = 'published' and ck.deleted_at is null and ck.purged_at is null
  where (ck.id is not null or w.done_at is not null)
    and (
      w.source_cook_id = fc.id
      or exists (select 1 from pair p where p.cook_id = fc.id and p.other_wish_id = w.id)
    );
$$;

--
-- Name: cook_my_wish(uuid, uuid[]); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.cook_my_wish(p_viewer uuid, p_cook_ids uuid[]) RETURNS TABLE(cook_id uuid, wish_id uuid, relation text, added_at timestamp with time zone)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  with fc as (
    select c.id from public.cooks c
    where c.id = any(p_cook_ids) and c.user_id <> p_viewer
  ),
  pair as materialized (
    select p.cook_id, p.other_wish_id as wish_id, p.by_source
    from private.match_pairs(
      array(select m from private.match_items m join fc on fc.id = m.cook_id), array[p_viewer]
    ) p
    where p.other_wish_id is not null
  )
  select distinct on (p.cook_id)
    p.cook_id,
    w.id,
    case when w.source_cook_id = p.cook_id then 'from_this' when p.by_source then 'same_dish' else 'same_name' end,
    w.created_at
  from pair p
  join public.wishes w on w.id = p.wish_id and w.user_id = p_viewer and w.deleted_at is null
  -- 還沒做過：沒有標成做過了，寫出的紀錄也不在了（和「我們之間」的算法相同）
  where w.done_at is null
    and not exists (
      select 1 from public.cooks ck
      where ck.id = w.cooked_cook_id
        and ck.status = 'published' and ck.deleted_at is null and ck.purged_at is null
    )
  order by p.cook_id, coalesce(w.source_cook_id = p.cook_id, false) desc, p.by_source desc, w.created_at desc, w.id desc;
$$;

--
-- Name: cook_photos_pending(uuid); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.cook_photos_pending(p_cook_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select exists (
    select 1
    from public.photos p
    join public.cooks c on c.id = p.owner_id
    where p.owner_type = 'cook' and p.owner_id = p_cook_id
      and (
        p.edit is not null
        or greatest(p.width, p.height) > 1600
        or (
          c.photo_ratio is not null
          and abs((p.width::numeric / p.height) / (case c.photo_ratio when 'tall' then 0.8 when 'square' then 1.0 else 4.0 / 3 end) - 1) > 0.02
        )
      )
  )
$$;

--
-- Name: cook_text_hash(text, text); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.cook_text_hash(p_title text, p_body text) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$
  select md5(coalesce(p_title, '') || chr(1) || coalesce(p_body, ''));
$$;

--
-- Name: cooks_before_write(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.cooks_before_write() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_today date;
begin
  perform private.assert_text_limit('title', new.title);
  perform private.assert_text_limit('subtitle', new.subtitle);
  perform private.assert_text_limit('body', new.body);

  if new.version_id is not null and new.user_id is not null and not exists (
    select 1 from public.versions v where v.id = new.version_id and v.user_id = new.user_id
  ) then
    raise exception 'cook_version_not_owned' using errcode = '23514',
      hint = '紀錄只能接在自己的版本後面';
  end if;

  if tg_op = 'UPDATE' and old.user_id is not null and new.user_id is not null and old.user_id <> new.user_id then
    raise exception 'cook_owner_immutable' using errcode = '23514';
  end if;

  -- 做的日期：新增，或日期有改的時候檢查；已經存在的日期不重查（不影響舊資料）
  if new.user_id is not null and (tg_op = 'INSERT' or new.cooked_on is distinct from old.cooked_on) then
    select (now() at time zone coalesce(s.timezone, 'Asia/Taipei'))::date into v_today
      from (select 1) x left join public.user_settings s on s.user_id = new.user_id;
    if new.cooked_on > v_today + 1 then
      raise exception 'invalid_argument: cooked_on' using errcode = '22023', detail = 'future';
    end if;
  end if;

  return new;
end;
$$;

--
-- Name: cooks_delete_photos(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.cooks_delete_photos() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  delete from public.photos where owner_type = 'cook' and owner_id = old.id;
  return old;
end;
$$;

--
-- Name: create_welcome_post(uuid, uuid); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.create_welcome_post(p_new_user uuid, p_inviter uuid) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO ''
    AS $$
  insert into public.posts (id, kind, author_id, venue_user_id, visibility, published_at)
  values (p_new_user, 'member_joined', p_new_user, p_inviter, 'friends', now())
  on conflict (id) do nothing;
$$;

--
-- Name: data_invariants(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.data_invariants() RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select jsonb_build_object(
    -- 已發佈、沒被清除的紀錄沒有動態
    'cook_without_post', (
      select count(*) from public.cooks c
      where c.status = 'published' and c.purged_at is null
        and not exists (select 1 from public.posts p where p.id = c.id)),
    -- 紀錄的動態和紀錄對不上（作者、場地、可見範圍、菜、發佈時間、刪除時間）
    'cook_post_mismatch', (
      select count(*) from public.posts p
      join public.cooks c on c.id = p.id
      join public.versions v on v.id = c.version_id
      where p.kind = 'cook'
        and (p.author_id, p.venue_user_id, p.visibility, p.dish_id, p.published_at, p.deleted_at)
          is distinct from (c.user_id, v.venue_user_id, c.visibility, v.dish_id, c.published_at, c.deleted_at)),
    -- 動態指向不存在（或已經不該有動態）的紀錄、想做
    'post_without_source', (
      select count(*) from public.posts p
      where (p.kind = 'cook' and not exists (
              select 1 from public.cooks c where c.id = p.id and c.status = 'published' and c.purged_at is null))
         or (p.kind = 'wish' and not exists (select 1 from public.wishes w where w.id = p.id))),
    -- 分享到動態的想做沒有動態，或對不上
    'wish_post_mismatch', (
      select count(*) from public.wishes w
      left join public.posts p on p.id = w.id
      where w.shared_to_feed
        and (p.id is null
          or (p.author_id, p.visibility, p.dish_id, p.deleted_at)
             is distinct from (w.user_id, 'friends', w.dish_id, w.deleted_at))),
    'seasonal_post_mismatch', (
      select count(*) from public.seasonal_cards s
      full join (select p.id, p.published_at from public.posts p where p.kind = 'seasonal') p on p.id = s.id
      where (s.status = 'published' or p.id is not null)
        and (s.id is null or p.id is null or p.published_at is distinct from s.published_at)),
    -- 帳號少了設定或公開身分
    'user_missing_rows', (
      select count(*) from public.user_profiles u
      where not exists (select 1 from public.user_settings s where s.user_id = u.user_id)
         or not exists (select 1 from public.user_identities i where i.user_id = u.user_id)),
    -- 封鎖了還是好友
    'blocked_friends', (
      select count(*) from public.friendships f
      where f.status = 'accepted'
        and exists (select 1 from public.blocks b
                    where (b.user_id = f.user_low_id and b.blocked_user_id = f.user_high_id)
                       or (b.user_id = f.user_high_id and b.blocked_user_id = f.user_low_id)))
  );
$$;

--
-- Name: delete_welcome_post_with_user(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.delete_welcome_post_with_user() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  delete from public.posts p where p.id = old.user_id and p.kind = 'member_joined';
  return old;
end;
$$;

--
-- Name: dish_candidates(text, text, integer); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.dish_candidates(p_title text, p_first text DEFAULT NULL::text, p_limit integer DEFAULT 10) RETURNS TABLE(id text, name text, ord bigint)
    LANGUAGE plpgsql STABLE
    SET search_path TO ''
    AS $$
declare
  v_q text := private.normalize_term(btrim(p_title));
  v_clean text := private.clean_dish_title(p_title);
  v_first text := coalesce(p_first, private.match_dish_suffix(p_title));
begin
  return query
  select s.id, s.name, row_number() over (order by s.tier, s.score desc, s.id)
  from (
    select d.id, d.name,
      case when d.id = v_first then 1 when t.len is not null then 2 else 3 end as tier,
      coalesce(t.len, greatest(
        extensions.similarity(private.dish_trgm_text(d.match_terms), v_q),
        extensions.word_similarity(v_q, private.dish_trgm_text(d.match_terms)),
        case when exists (
          select 1 from unnest(d.match_terms) m
          where char_length(m) >= 2 and v_clean <> '' and position(v_clean in m) > 0
        ) then 1.0 else 0.0 end
      ))::double precision as score
    from public.dishes d
    cross join lateral (
      select max(char_length(m)) as len from unnest(d.match_terms) m
      where char_length(m) >= 2 and position(m in v_clean) > 0
    ) t
    where not d.deprecated
  ) s
  where s.tier < 3 or s.score >= 0.2
  order by s.tier, s.score desc, s.id
  limit p_limit;
end;
$$;

--
-- Name: dish_trgm_text(text[]); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.dish_trgm_text(p_terms text[]) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$
  select array_to_string(p_terms, ' ');
$$;

--
-- Name: dishes_of(uuid, uuid); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.dishes_of(p_owner uuid, p_viewer uuid) RETURNS TABLE(group_key text, dish_id text, dish_name text, cover_cook_id uuid, cover_photo_id uuid, cover_thumb_path text, last_cook_id uuid, last_cooked_on date, last_title text, first_cooked_on date, cook_count integer, versions jsonb)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  with pc as (
    select c.id, c.version_id, c.title, c.cooked_on, c.published_at
    from public.cooks c
    where c.user_id = p_owner and c.status = 'published' and c.deleted_at is null and c.purged_at is null
      -- 自己的一律看得到，不用逐筆判斷
      and (p_owner = p_viewer or private.can_view_cook(p_viewer, c.id))
  ),
  vv as (
    select v.id, v.label, v.starred_cook_id, v.created_at, v.branched_from_version_id is not null as branched,
           coalesce(v.dish_id, v.branched_from_version_id::text, v.id::text) as gkey
    from public.versions v
    where v.user_id = p_owner and exists (select 1 from pc where pc.version_id = v.id)
  ),
  ranked as (
    select pc.id, pc.version_id, pc.title, pc.cooked_on, vv.gkey,
           row_number() over (partition by vv.gkey order by pc.cooked_on desc, pc.published_at desc, pc.id desc) as g_rank
    from pc join vv on vv.id = pc.version_id
  ),
  ver as (
    select vv.id, vv.gkey, vv.label, vv.created_at, vv.branched, rep.id as rep_cook_id, rep.title as rep_title,
           rep.cooked_on as rep_cooked_on, rep.is_star,
           (select count(*)::int from pc where pc.version_id = vv.id) as n
    from vv
    cross join lateral (
      select pc.id, pc.title, pc.cooked_on, coalesce(pc.id = vv.starred_cook_id, false) as is_star
      from pc where pc.version_id = vv.id
      order by coalesce(pc.id = vv.starred_cook_id, false) desc, pc.cooked_on desc, pc.published_at desc, pc.id desc
      limit 1
    ) rep
  ),
  grp as (
    select r.gkey, min(r.cooked_on) as first_on, count(*)::int as n,
           max(r.id::text) filter (where r.g_rank = 1)::uuid as last_cook_id
    from ranked r group by r.gkey
  ),
  cover as (
    select distinct on (ve.gkey) ve.gkey, ve.rep_cook_id as cook_id
    from ver ve order by ve.gkey, ve.is_star desc, ve.rep_cooked_on desc, ve.rep_cook_id desc
  )
  select g.gkey, d.id, d.name, cv.cook_id, ph.id, ph.thumb_path,
         g.last_cook_id, lc.cooked_on, lc.title, g.first_on, g.n,
         (select jsonb_agg(jsonb_build_object(
             'version_id', ve.id, 'label', ve.label, 'name', coalesce(ve.label, ve.rep_title),
             'starred', ve.is_star, 'cook_count', ve.n, 'branched', ve.branched
           ) order by ve.branched, ve.created_at, ve.id)
          from ver ve where ve.gkey = g.gkey)
  from grp g
  join pc lc on lc.id = g.last_cook_id
  join cover cv on cv.gkey = g.gkey
  left join public.dishes d on d.id = g.gkey
  left join lateral (
    select p.id, p.thumb_path from public.photos p
    where p.owner_type = 'cook' and p.owner_id = cv.cook_id
    order by p.sort_order limit 1
  ) ph on true
  order by lc.cooked_on desc, g.last_cook_id desc;
$$;

--
-- Name: dispatch_background_jobs(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.dispatch_background_jobs() RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_url text;
  v_token text;
begin
  if not exists (
    select 1 from public.background_jobs j
    where j.status = 'pending' and j.run_after <= now()
      and (j.created_at <= now() - interval '2 minutes'
           or (select count(*) from public.background_jobs b where b.status = 'pending' and b.run_after <= now()) >= 20)
  ) then
    return;
  end if;
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'background_jobs_url';
  select decrypted_secret into v_token from vault.decrypted_secrets where name = 'background_jobs_token';
  if v_url is null or v_token is null then
    return;
  end if;
  perform net.http_post(
    url := v_url,
    headers := jsonb_build_object('content-type', 'application/json', 'authorization', 'Bearer ' || v_token),
    body := '{}'::jsonb,
    timeout_milliseconds := 55000
  );
end;
$$;

--
-- Name: dispatch_due_pushes(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.dispatch_due_pushes() RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_ids uuid[];
  v_id uuid;
begin
  update public.notifications n set push_due_at = null where n.push_due_at < now() - interval '1 hour';
  with claimed as (
    update public.notifications n set push_due_at = null
    where n.push_due_at <= now()
    returning n.id
  )
  select coalesce(array_agg(c.id), '{}') into v_ids from claimed c;
  foreach v_id in array v_ids loop
    perform private.send_push_request(v_id);
  end loop;
end;
$$;

--
-- Name: dispatch_push(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.dispatch_push() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if new.type = 'comment_reaction' then
    return null;
  end if;
  if not exists (select 1 from public.push_subscriptions s where s.user_id = new.user_id) then
    return null;
  end if;
  begin
    if new.type = 'reaction' then
      update public.notifications n
      set push_due_at = now() + make_interval(mins => coalesce((select c.reaction_push_delay_minutes from public.app_config c), 1))
      where n.id = new.id;
    else
      perform private.send_push_request(new.id);
    end if;
  exception when others then
    null;
  end;
  return null;
end;
$$;

--
-- Name: drop_version_if_empty(uuid); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.drop_version_if_empty(p_version_id uuid) RETURNS void
    LANGUAGE sql
    SET search_path TO ''
    AS $$
  delete from public.versions v
  where v.id = p_version_id
    and not exists (select 1 from public.cooks c where c.version_id = v.id);
$$;

--
-- Name: enqueue_dish_review(timestamp with time zone); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.enqueue_dish_review(p_now timestamp with time zone DEFAULT now()) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if not coalesce((select c.ai_enabled from public.app_config c), false)
     or private.ai_budget_state(p_now) ->> 'state' = 'exhausted'
     or (select count(*) from private.pending_dish_names()) < 20 then
    return;
  end if;
  insert into public.background_jobs (kind, dedupe_key, payload)
    values ('dish_review', to_char(p_now at time zone 'Asia/Taipei', 'YYYY-MM'), '{"batch": 1}')
    on conflict (kind, dedupe_key) where status in ('pending', 'running') do nothing;
end;
$$;

--
-- Name: enqueue_organize_cook(uuid, interval); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.enqueue_organize_cook(p_cook_id uuid, p_delay interval) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid;
  v_ctx jsonb;
  v_per_hour integer;
  v_run_after timestamptz := now() + coalesce(p_delay, interval '0');
begin
  select c.user_id into v_user from public.cooks c
    where c.id = p_cook_id and c.status = 'published' and c.deleted_at is null and c.purged_at is null;
  if v_user is null then
    return;
  end if;
  v_ctx := public.ai_get_context(v_user);
  if v_ctx is null or v_ctx ->> 'status' <> 'active' or (v_ctx ->> 'ai_paused')::boolean then
    return;
  end if;

  select (c.ai_protection ->> 'perHour')::integer into v_per_hour from public.app_config c where c.id;
  if v_per_hour is not null and (
    select count(*) from public.background_jobs j
    where j.kind = 'organize_cook' and j.requested_by = v_user and j.created_at > now() - interval '1 hour'
  ) >= v_per_hour then
    v_run_after := greatest(v_run_after, date_trunc('hour', now()) + interval '1 hour');
  end if;

  insert into public.background_jobs (kind, dedupe_key, payload, requested_by, run_after)
    values ('organize_cook', p_cook_id::text, jsonb_build_object('cook_id', p_cook_id), v_user, v_run_after)
    on conflict (kind, dedupe_key) where status in ('pending', 'running')
    do update set run_after = greatest(public.background_jobs.run_after, excluded.run_after)
      where public.background_jobs.status = 'pending';
end;
$$;

--
-- Name: enqueue_seasonal_calendar(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.enqueue_seasonal_calendar() RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO ''
    AS $$
  insert into public.background_jobs (kind, dedupe_key)
  values ('seasonal_calendar', 'calendar')
  on conflict (kind, dedupe_key) where status in ('pending', 'running') do nothing;
$$;

--
-- Name: enqueue_seasonal_draft(timestamp with time zone); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.enqueue_seasonal_draft(p_now timestamp with time zone DEFAULT now()) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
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

--
-- Name: enqueue_seasonal_links(timestamp with time zone); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.enqueue_seasonal_links(p_now timestamp with time zone DEFAULT now()) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_next date := (date_trunc('month', p_now at time zone 'Asia/Taipei') + interval '1 month')::date;
  v_prev date := (v_next - interval '1 month')::date;
  v_year integer := extract(year from v_next);
  v_month integer := extract(month from v_next);
  v_items text[];
begin
  if exists (
    select 1 from vault.decrypted_secrets s
    where s.name = 'background_jobs_url' and s.decrypted_secret like '%usnsgpcutztcmnjbqopg%') then
    return;
  end if;

  select array_agg(x.item ->> 'name' order by x.ord) into v_items
  from public.dict_calendar c, jsonb_array_elements(c.data -> 'items') with ordinality as x(item, ord)
  where x.item -> 'months' @> to_jsonb(v_month)
    and not exists (
      select 1 from public.seasonal_links l
      where l.year = v_year and l.month = v_month and l.item_name = x.item ->> 'name');

  if not coalesce((select c.ai_enabled from public.app_config c), false)
     or private.ai_budget_state(p_now) ->> 'state' = 'exhausted' then
    insert into public.seasonal_links (year, month, item_name, url, title, source, published_month, position)
    select v_year, v_month, l.item_name, l.url, l.title, l.source, l.published_month, l.position
    from public.seasonal_links l
    where l.year = extract(year from v_prev) and l.month = extract(month from v_prev) and l.item_name = any (v_items)
      and not exists (select 1 from public.seasonal_links h where h.url = l.url and h.hidden_at is not null);
    return;
  end if;

  insert into public.background_jobs (kind, dedupe_key, payload)
  select 'seasonal_links', to_char(v_next, 'YYYY-MM') || ':' || i.name,
    jsonb_build_object('year', v_year, 'month', v_month, 'item', i.name)
  from unnest(v_items) as i(name)
  on conflict (kind, dedupe_key) where status in ('pending', 'running') do nothing;
end;
$$;

--
-- Name: feed_candidates(uuid, timestamp with time zone, uuid); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.feed_candidates(p_user uuid, p_before_published_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id uuid DEFAULT NULL::uuid) RETURNS TABLE(id uuid, kind text, author_id uuid, published_at timestamp with time zone, dish_id text)
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  with unmuted as materialized (
    select f.friend_id
    from private.friend_ids(p_user) f(friend_id)
    where not exists (
      select 1 from public.friend_preferences fp
      where fp.user_id = p_user and fp.friend_id = f.friend_id and fp.mute_feed
    )
  ),
  muted as materialized (
    select fp.friend_id from public.friend_preferences fp where fp.user_id = p_user and fp.mute_feed
  )
  select p.id, p.kind, p.author_id, p.published_at, p.dish_id
  from public.posts p
  where p.deleted_at is null
    and (p_before_published_at is null or (p.published_at, p.id) < (p_before_published_at, p_before_id))
    and (
      (p.author_id = p_user and (p.kind = 'cook' or p.visibility = 'friends'))
      or (
        p.visibility = 'friends'
        and p.author_id is distinct from p_user
        and not exists (select 1 from muted m where m.friend_id = p.author_id)
        -- 歡迎卡片：按過「不認識」的人，他的歡迎卡片不出現在我的動態
        and not (p.kind = 'member_joined' and exists (
          select 1 from public.friend_suggestion_dismissals d
          where d.user_id = p_user and d.dismissed_user_id = p.author_id
        ))
        and (
          p.author_id in (select friend_id from unmuted)
          or p.venue_user_id in (select friend_id from unmuted)
          or p.venue_user_id = p_user
        )
      )
      -- 時節卡：從加入的那個月（台灣時間）開始放
      or (p.kind = 'seasonal' and p.published_at >= (
        select date_trunc('month', u.created_at at time zone 'Asia/Taipei') at time zone 'Asia/Taipei'
        from public.user_profiles u where u.user_id = p_user
      ))
    )
$$;

--
-- Name: feed_recap_data(uuid, timestamp with time zone); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.feed_recap_data(p_user uuid, p_seen timestamp with time zone) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  -- 沒看過的朋友紀錄至少幾則才出現
  c_min_unseen constant integer := 6;
  -- 卡片上最多放幾張照片（一則紀錄一張）
  c_max_photos constant integer := 6;
  v_result jsonb;
begin
  if p_seen is null then
    return null;
  end if;

  with friends as materialized (
    select f.friend_id
    from private.friend_ids(p_user) f(friend_id)
    where not private.is_blocked(p_user, f.friend_id)
      and not exists (
        select 1 from public.friend_preferences fp
        where fp.user_id = p_user and fp.friend_id = f.friend_id and fp.mute_feed
      )
  ),
  unseen as materialized (
    select p.id, p.author_id, p.published_at
    from public.posts p
    join public.cooks c on c.id = p.id
    where p.kind = 'cook' and p.visibility = 'friends' and p.deleted_at is null
      and p.published_at > p_seen
      and p.author_id in (select fr.friend_id from friends fr)
      and c.status = 'published' and c.visibility = 'friends'
      and c.deleted_at is null and c.purged_at is null
  ),
  authors as (
    select u.author_id, i.display_name, max(u.published_at) as latest
    from unseen u
    join public.user_identities i on i.user_id = u.author_id
    group by u.author_id, i.display_name
  ),
  top as (
    select u.id, u.author_id, u.published_at
    from unseen u
    order by u.published_at desc, u.id desc
    limit c_max_photos
  )
  select jsonb_build_object(
    'authors', (select jsonb_agg(jsonb_build_object('id', a.author_id, 'name', a.display_name) order by a.latest desc, a.author_id) from authors a),
    'cooks', (
      select jsonb_agg(jsonb_build_object(
          'cook_id', t.id,
          'author_id', t.author_id,
          'author_name', i.display_name,
          'title', c.title,
          'photos', coalesce((
            select jsonb_agg(jsonb_build_object('thumb_path', ph.thumb_path, 'feed_path', ph.feed_path, 'width', ph.width, 'height', ph.height) order by ph.sort_order)
            from public.photos ph where ph.owner_type = 'cook' and ph.owner_id = t.id
          ), '[]'::jsonb)
        ) order by t.published_at desc, t.id desc)
      from top t
      join public.cooks c on c.id = t.id
      join public.user_identities i on i.user_id = t.author_id
    )
  )
  into v_result
  where (select count(*) from unseen) >= c_min_unseen;

  return v_result;
end;
$$;

--
-- Name: friend_dish_pairs(uuid, uuid[]); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.friend_dish_pairs(p_viewer uuid, p_friends uuid[]) RETURNS TABLE(friend_id uuid, rank integer, t_cook uuid, t_wish uuid, t_title text, t_ancestors uuid[], t_at timestamp with time zone, m_cook uuid, m_wish uuid, m_ancestors uuid[], m_at timestamp with time zone, latest timestamp with time zone, gkey text)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  with item as materialized (
    -- 紀錄：已發佈、沒刪除；他的要我看得到
    select c.id as key, c.user_id, c.user_id = p_viewer as mine, true as done, c.id as cook_id, null::uuid as wish_id,
           c.title, c.published_at as at,
           array(select s.ancestor_id from public.cook_sources s where s.cook_id = c.id and s.kind = 'ancestor') as ancestor_ids
    from public.cooks c
    where c.user_id = any (p_viewer || p_friends)
      and c.status = 'published' and c.deleted_at is null and c.purged_at is null
      and (c.user_id = p_viewer or c.visibility = 'friends')
    union all
    -- 想做：我的全部（含沒分享的）；他的只有分享中的。
    -- 做過了＝寫出的紀錄還在，或標成做過了；寫出的紀錄我看得到時，這一筆就用那筆紀錄
    select w.id, w.user_id, w.user_id = p_viewer, ck.id is not null or w.done_at is not null,
           case when ck.id is not null and (w.user_id = p_viewer or ck.visibility = 'friends') then ck.id end,
           w.id, w.title, w.created_at,
           case when w.ancestor_id is null then '{}'::uuid[] else array[w.ancestor_id] end
    from public.wishes w
    left join public.cooks ck on ck.id = w.cooked_cook_id
      and ck.status = 'published' and ck.deleted_at is null and ck.purged_at is null
    where w.user_id = any (p_viewer || p_friends) and w.deleted_at is null
      and (w.user_id = p_viewer or w.shared_to_feed)
  ),
  -- 他的一筆和我的一筆兩兩比（規則見 match_pairs）。不照一道菜分組：和中間那筆都像的兩筆，來源可能不同
  pair as materialized (
    select t.user_id as friend, t.key as t_key, m.key as m_key,
           case when t.done and m.done then 1 when m.done then 2 when t.done then 3 else 4 end as rank,
           t.cook_id as t_cook, t.wish_id as t_wish, t.title as t_title, t.ancestor_ids as t_ancestors, t.at as t_at,
           m.cook_id as m_cook, m.wish_id as m_wish, m.ancestor_ids as m_ancestors, m.at as m_at
    from private.match_pairs(
      array(
        select mi from private.match_items mi
        join item i on i.mine and i.key = coalesce(mi.wish_id, mi.cook_id)
      ),
      p_friends
    ) p
    join item m on m.mine and m.key = coalesce(p.wish_id, p.cook_id)
    join item t on not t.mine and t.key = coalesce(p.other_wish_id, p.other_cook_id)
  ),
  -- 先挑誰：都做過 → 他想做、我做過 → 我想做、他做過 → 都想做；同一組裡有紀錄的優先，再挑最近的
  ordered as materialized (
    select p.*, row_number() over (
      partition by p.friend
      order by p.rank, (p.t_cook is null), (p.m_cook is null), greatest(p.t_at, p.m_at) desc, least(p.t_at, p.m_at) desc, p.t_key desc, p.m_key desc
    ) as ord
    from pair p
  ),
  -- 一道菜只出現一次（我的同一筆可以同時對到好幾位朋友，所以每位朋友各自算）：和這一對的任何一邊是同一道菜的，有排更前面的就讓它
  t_best as (select o.t_key, min(o.ord) as ord, max(o.t_at) as t_at from ordered o group by o.t_key),
  m_best as (select o.friend, o.m_key, min(o.ord) as ord, max(o.m_at) as m_at from ordered o group by o.friend, o.m_key),
  near_m as (
    select o.friend, o.m_key, min(b.ord) as ord, max(b.t_at) as latest
    from ordered o join t_best b on b.t_key = o.t_key group by o.friend, o.m_key
  ),
  near_t as (
    select o.t_key, min(b.ord) as ord, max(b.m_at) as latest
    from ordered o join m_best b on b.friend = o.friend and b.m_key = o.m_key group by o.t_key
  ),
  deduped as (
    -- 想做和它寫出的紀錄會給出同一對，只列一次
    select distinct on (o.friend, coalesce(o.t_cook, o.t_wish), coalesce(o.m_cook, o.m_wish))
      o.*, greatest(nm.latest, nt.latest) as latest, o.t_key::text || ':' || o.m_key::text as gkey
    from ordered o
    join near_m nm on nm.friend = o.friend and nm.m_key = o.m_key
    join near_t nt on nt.t_key = o.t_key
    where o.ord = least(nm.ord, nt.ord)
    order by o.friend, coalesce(o.t_cook, o.t_wish), coalesce(o.m_cook, o.m_wish), o.ord
  )
  select d.friend, d.rank, d.t_cook, d.t_wish, d.t_title, d.t_ancestors, d.t_at,
         d.m_cook, d.m_wish, d.m_ancestors, d.m_at, d.latest, d.gkey
  from deduped d;
$$;

--
-- Name: friend_ids(uuid); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.friend_ids(p_user uuid) RETURNS SETOF uuid
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select f.user_high_id from public.friendships f where f.user_low_id = p_user and f.status = 'accepted'
  union all
  select f.user_low_id from public.friendships f where f.user_high_id = p_user and f.status = 'accepted';
$$;

--
-- Name: friend_suggestion_rows(uuid, integer); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.friend_suggestion_rows(p_user uuid, p_limit integer) RETURNS TABLE(user_id uuid, display_name text, mutual_names text[], more_mutuals boolean, mutual_ids uuid[])
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_min integer := case when private.has_few_friends(p_user) then 1 else 2 end;
begin
  -- 自己不想看
  if not coalesce((select s.show_suggestions from public.user_settings s where s.user_id = p_user), true) then
    return;
  end if;

  return query
  with pairs as (
    select mf.friend_id as mutual_id,
           case when f.user_low_id = mf.friend_id then f.user_high_id else f.user_low_id end as cand_id
    from private.friend_ids(p_user) mf(friend_id)
    join public.user_profiles mp on mp.user_id = mf.friend_id and mp.status = 'active'
    join public.friendships f
      on f.status = 'accepted' and mf.friend_id in (f.user_low_id, f.user_high_id)
  ),
  picked as materialized (
    select p.cand_id, count(*) as n, up.created_at as joined_at
    from pairs p
    join public.user_profiles up on up.user_id = p.cand_id and up.status = 'active'
    where p.cand_id <> p_user
      and not exists (
        select 1 from public.friendships f
        where f.user_low_id = least(p_user, p.cand_id) and f.user_high_id = greatest(p_user, p.cand_id)
      )
      and not private.is_blocked(p_user, p.cand_id)
      and not exists (
        select 1 from public.friend_suggestion_dismissals d
        where d.user_id = p_user and d.dismissed_user_id = p.cand_id
      )
      and not exists (
        select 1 from public.friend_request_declines d
        where d.requester_id = p_user and d.target_id = p.cand_id and d.declined_at > now() - interval '30 days'
      )
      -- 對方不想被列進別人的「可能認識的人」
      and coalesce((select s.suggest_me from public.user_settings s where s.user_id = p.cand_id), true)
    group by p.cand_id, up.created_at
    -- 好友夠多的人：只有 1 位共同好友時，多半只是「某位朋友認識很多人」
    having count(*) >= v_min
    order by count(*) desc, up.created_at desc, p.cand_id
    limit p_limit
  )
  select k.cand_id, ci.display_name, m.mutual_names, m.more_mutuals, m.mutual_ids
  from picked k
  join public.user_identities ci on ci.user_id = k.cand_id
  join private.mutual_friends(p_user, (select array_agg(q.cand_id) from picked q)) m on m.other_id = k.cand_id
  order by k.n desc, k.joined_at desc, k.cand_id;
end;
$$;

--
-- Name: has_few_friends(uuid); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.has_few_friends(p_user uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select count(*) < 5
  from private.friend_ids(p_user) f(id)
  join public.user_profiles p on p.user_id = f.id and p.status = 'active';
$$;

--
-- Name: hash_invite_token(text); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.hash_invite_token(p_token text) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$
  select encode(extensions.digest(p_token, 'sha256'), 'hex');
$$;

--
-- Name: health_problems(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.health_problems() RETURNS text[]
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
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

--
-- Name: identity_level(uuid, uuid); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.identity_level(p_viewer uuid, p_user uuid) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select case
    when p_viewer is null or p_user is null then 'anonymous'
    when p_viewer = p_user then 'self'
    when private.is_blocked(p_viewer, p_user) then 'anonymous'
    when private.is_friend(p_viewer, p_user) or private.is_friend_of_friend(p_viewer, p_user) then 'named'
    else 'anonymous'
  end;
$$;

--
-- Name: import_calendar(jsonb); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.import_calendar(p_calendar jsonb) RETURNS void
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
declare
  v_bad text;
begin
  insert into public.dict_calendar (id, data) values (true, p_calendar)
  on conflict (id) do update set data = excluded.data;

  select string_agg(distinct d.id, ', ') into v_bad
  from jsonb_array_elements(p_calendar -> 'holidays') h, jsonb_array_elements_text(h -> 'dishIds') d (id)
  where d.id not in (select x.id from public.dishes x where x.origin = 'dictionary');
  if v_bad is not null then
    raise exception 'calendar_unknown_dish: %', v_bad using errcode = '23503';
  end if;

  select string_agg(distinct i ->> 'ingredientId', ', ') into v_bad
  from jsonb_array_elements(p_calendar -> 'items') i
  where i ? 'ingredientId' and i ->> 'ingredientId' not in (select x.id from public.dict_ingredients x);
  if v_bad is not null then
    raise exception 'calendar_unknown_ingredient: %', v_bad using errcode = '23503';
  end if;

  select string_agg(h.id, ', ') into v_bad
  from (
    select h ->> 'id' as id from jsonb_array_elements(p_calendar -> 'holidays') h group by 1 having count(*) > 1
  ) h;
  if v_bad is not null then
    raise exception 'calendar_holiday_duplicated: %', v_bad using errcode = '23505';
  end if;

  -- 格式已經限定是 24 個名稱之一，所以「24 筆、都不同」就是齊全
  if (select count(*) <> 24 or count(distinct h #>> '{date,term}') <> 24
      from jsonb_array_elements(p_calendar -> 'holidays') h where h #>> '{date,type}' = 'solar_term') then
    raise exception 'calendar_solar_terms_incomplete' using errcode = '23514', hint = '24 節氣要各一筆';
  end if;

  select string_agg(m::text, ', ' order by m) into v_bad
  from generate_series(1, 12) m
  where not exists (
    select 1 from jsonb_array_elements(p_calendar -> 'items') i where i -> 'months' @> to_jsonb(m)
  );
  if v_bad is not null then
    raise exception 'calendar_month_empty: %', v_bad using errcode = '23514', hint = '每個月都要有當季食材';
  end if;

  select string_agg(format('%s（%s 月）', t.name, t.month), '、') into v_bad
  from (
    select i ->> 'name' as name, m.month
    from jsonb_array_elements(p_calendar -> 'items') i, jsonb_array_elements_text(i -> 'months') m (month)
    group by 1, 2
    having count(*) > 1
  ) t;
  if v_bad is not null then
    raise exception 'calendar_item_overlap: %', v_bad using errcode = '23505', hint = '同名食材的月份不能重疊';
  end if;
end;
$$;

--
-- Name: import_dictionaries(jsonb); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.import_dictionaries(p_data jsonb) RETURNS text
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
declare
  v_version text;
begin
  v_version := private.import_dictionaries_core(p_data);
  if p_data ? 'calendar' then
    perform private.import_calendar(p_data -> 'calendar');
  end if;
  if p_data ? 'ingredientGuides' then
    perform private.import_ingredient_guides(p_data -> 'ingredientGuides');
  end if;
  perform private.rematch_dishes();
  return v_version;
end;
$$;

--
-- Name: import_dictionaries_core(jsonb); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.import_dictionaries_core(p_data jsonb) RETURNS text
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
declare
  v_bad text;
begin
  if coalesce(p_data ->> 'version', '') = '' then
    raise exception 'dictionary_version_missing' using errcode = '22023';
  end if;

  -- ID 不能消失
  select string_agg(id, ', ') into v_bad
  from (
    select id from public.dict_ingredients
      where id not in (select x ->> 'id' from jsonb_array_elements(coalesce(p_data -> 'ingredients', '[]')) x)
    union all
    select id from public.dict_techniques
      where id not in (select x ->> 'id' from jsonb_array_elements(coalesce(p_data -> 'techniques', '[]')) x)
    union all
    select id from public.dict_equipment_types
      where id not in (select x ->> 'id' from jsonb_array_elements(coalesce(p_data -> 'equipmentTypes', '[]')) x)
    union all
    select id from public.dishes
      where origin = 'dictionary'
        and id not in (select x ->> 'id' from jsonb_array_elements(coalesce(p_data -> 'dishes', '[]')) x)
  ) gone;
  if v_bad is not null then
    raise exception 'dictionary_id_removed: %', v_bad using errcode = '23503',
      hint = '字典 ID 不能刪除，請改標 deprecated';
  end if;

  select string_agg(id, ', ') into v_bad
  from public.dishes
  where origin = 'emerged'
    and id in (select x ->> 'id' from jsonb_array_elements(coalesce(p_data -> 'dishes', '[]')) x);
  if v_bad is not null then
    raise exception 'dictionary_id_taken: %', v_bad using errcode = '23505';
  end if;

  set constraints all deferred;

  insert into public.dict_ingredients as t (id, name, aliases, family, category, season_months, deprecated, replaced_by)
  select
    x ->> 'id',
    x ->> 'name',
    array(select jsonb_array_elements_text(coalesce(x -> 'aliases', '[]'))),
    x ->> 'family',
    x ->> 'category',
    array(select jsonb_array_elements_text(coalesce(x -> 'seasonMonths', '[]'))::smallint),
    coalesce((x ->> 'deprecated')::boolean, false),
    x ->> 'replacedBy'
  from jsonb_array_elements(coalesce(p_data -> 'ingredients', '[]')) x
  on conflict (id) do update set
    name = excluded.name, aliases = excluded.aliases, family = excluded.family, category = excluded.category,
    season_months = excluded.season_months, deprecated = excluded.deprecated, replaced_by = excluded.replaced_by;

  insert into public.dict_techniques as t (id, name, aliases, technique_group, deprecated, replaced_by)
  select
    x ->> 'id',
    x ->> 'name',
    array(select jsonb_array_elements_text(coalesce(x -> 'aliases', '[]'))),
    x ->> 'group',
    coalesce((x ->> 'deprecated')::boolean, false),
    x ->> 'replacedBy'
  from jsonb_array_elements(coalesce(p_data -> 'techniques', '[]')) x
  on conflict (id) do update set
    name = excluded.name, aliases = excluded.aliases, technique_group = excluded.technique_group,
    deprecated = excluded.deprecated, replaced_by = excluded.replaced_by;

  insert into public.dict_equipment_types as t (id, name, aliases, category, deprecated, replaced_by)
  select
    x ->> 'id',
    x ->> 'name',
    array(select jsonb_array_elements_text(coalesce(x -> 'aliases', '[]'))),
    x ->> 'category',
    coalesce((x ->> 'deprecated')::boolean, false),
    x ->> 'replacedBy'
  from jsonb_array_elements(coalesce(p_data -> 'equipmentTypes', '[]')) x
  on conflict (id) do update set
    name = excluded.name, aliases = excluded.aliases, category = excluded.category,
    deprecated = excluded.deprecated, replaced_by = excluded.replaced_by;

  insert into public.dishes as t (
    id, origin, name, aliases, relative_ids, season_months, match_terms, deprecated, replaced_by
  )
  select
    d.id, 'dictionary', d.name, d.aliases, d.relative_ids, d.season_months,
    private.match_terms(d.name, d.aliases), d.deprecated, d.replaced_by
  from (
    select
      x ->> 'id' as id,
      x ->> 'name' as name,
      array(select jsonb_array_elements_text(coalesce(x -> 'aliases', '[]'))) as aliases,
      array(select jsonb_array_elements_text(coalesce(x -> 'relativeIds', '[]'))) as relative_ids,
      array(select jsonb_array_elements_text(coalesce(x -> 'seasonMonths', '[]'))::smallint) as season_months,
      coalesce((x ->> 'deprecated')::boolean, false) as deprecated,
      x ->> 'replacedBy' as replaced_by
    from jsonb_array_elements(coalesce(p_data -> 'dishes', '[]')) x
  ) d
  on conflict (id) do update set
    name = excluded.name, aliases = excluded.aliases, relative_ids = excluded.relative_ids,
    season_months = excluded.season_months, match_terms = excluded.match_terms,
    deprecated = excluded.deprecated, replaced_by = excluded.replaced_by;

  -- 陣列裡的參照（外鍵做不到的部分）
  select string_agg(distinct r, ', ') into v_bad
  from public.dishes d, unnest(d.relative_ids) r
  where d.origin = 'dictionary' and r not in (select id from public.dishes);
  if v_bad is not null then
    raise exception 'unknown_dish: %', v_bad using errcode = '23503';
  end if;

  select string_agg(format('%s（%s：%s）', term, dictionary, ids), '、') into v_bad
  from (
    select dictionary, term, string_agg(id, ', ' order by id) as ids
    from (
      select 'ingredients' as dictionary, id, unnest(private.match_terms(name, aliases)) as term
        from public.dict_ingredients where not deprecated
      union all
      select 'techniques', id, unnest(private.match_terms(name, aliases))
        from public.dict_techniques where not deprecated
      union all
      select 'equipmentTypes', id, unnest(private.match_terms(name, aliases))
        from public.dict_equipment_types where not deprecated
      union all
      select 'dishes', id, unnest(match_terms)
        from public.dishes where origin = 'dictionary' and not deprecated
    ) terms
    group by dictionary, term
    having count(*) > 1
  ) shared;
  if v_bad is not null then
    raise exception 'dictionary_term_shared: %', v_bad using errcode = '23505',
      hint = '同一個別名只能指到一個項目';
  end if;

  set constraints all immediate;

  insert into public.dict_version (id, version) values (true, p_data ->> 'version')
  on conflict (id) do update set version = excluded.version, imported_at = now();

  return p_data ->> 'version';
end;
$$;

--
-- Name: import_ingredient_guides(jsonb); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.import_ingredient_guides(p_guides jsonb) RETURNS void
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
declare
  v_bad text;
begin
  select string_agg(g ->> 'name', '、') into v_bad
  from jsonb_array_elements(p_guides) g
  where not exists (
    select 1 from public.dict_calendar c, jsonb_array_elements(c.data -> 'items') i
    where i ->> 'name' = g ->> 'name'
  );
  if v_bad is not null then
    raise exception 'ingredient_guide_unknown_item: %', v_bad using errcode = '23503', hint = '介紹要對得到當季食材';
  end if;

  select string_agg(t.name, '、') into v_bad
  from (select g ->> 'name' as name from jsonb_array_elements(p_guides) g group by 1 having count(*) > 1) t;
  if v_bad is not null then
    raise exception 'ingredient_guide_duplicated: %', v_bad using errcode = '23505';
  end if;

  delete from public.dict_ingredient_guides d
  where not exists (select 1 from jsonb_array_elements(p_guides) g where g ->> 'name' = d.name);

  insert into public.dict_ingredient_guides (name, data)
  select g ->> 'name', g - 'references' from jsonb_array_elements(p_guides) g
  on conflict (name) do update set data = excluded.data;
end;
$$;

--
-- Name: ingredient_guide_valid(jsonb); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.ingredient_guide_valid(p jsonb) RETURNS boolean
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $_$
  select extensions.jsonb_matches_schema(
    '{
      "type": "object",
      "properties": {
        "name": { "$ref": "#/$defs/text" },
        "photos": {
          "type": "array", "maxItems": 2,
          "items": {
            "type": "object",
            "properties": {
              "file": { "type": "string", "pattern": "^[a-z0-9]+(-[a-z0-9]+)*\\.webp$" },
              "kind": { "enum": ["market", "field"] },
              "alt": { "$ref": "#/$defs/text" },
              "credit": { "$ref": "#/$defs/text" },
              "license": { "enum": ["CC0", "PD", "CC BY", "CC BY-SA", "OGDL", "own"] },
              "licenseUrl": { "$ref": "#/$defs/url" },
              "sourceUrl": { "$ref": "#/$defs/url" }
            },
            "required": ["file", "kind", "alt", "credit", "license"],
            "additionalProperties": false,
            "if": { "properties": { "license": { "const": "own" } } },
            "else": { "required": ["licenseUrl", "sourceUrl"] }
          }
        },
        "about": { "$ref": "#/$defs/text" },
        "season": { "$ref": "#/$defs/text" },
        "pick": { "$ref": "#/$defs/text" },
        "store": { "$ref": "#/$defs/text" },
        "use": { "$ref": "#/$defs/text" },
        "makes": { "type": "array", "minItems": 2, "maxItems": 6, "uniqueItems": true, "items": { "$ref": "#/$defs/text" } }
      },
      "required": ["name", "photos", "about", "season", "pick", "store", "use", "makes"],
      "additionalProperties": false,
      "$defs": {
        "text": { "type": "string", "pattern": "\\S" },
        "url": { "type": "string", "pattern": "^https?://\\S+$" }
      }
    }'::json,
    p
  );
$_$;

--
-- Name: init_first_admin(text, text); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.init_first_admin(p_email text, p_display_name text DEFAULT '我'::text) RETURNS uuid
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
declare
  v_user_id uuid;
begin
  select id into v_user_id from auth.users where lower(email) = lower(btrim(p_email));
  if v_user_id is null then
    raise exception 'user_not_found: 先在 Authentication → Users 建立這個帳號' using errcode = 'P0002';
  end if;

  perform public.setup_new_user(v_user_id, p_display_name);
  update public.user_profiles set role = 'system_admin' where user_id = v_user_id;
  return v_user_id;
end;
$$;

--
-- Name: invite_card_next(uuid, jsonb); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.invite_card_next(p_user uuid, p_state jsonb) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_count integer := (p_state->>'appearances')::integer;
  v_shown timestamptz := (p_state->>'shownAt')::timestamptz;
  v_closed timestamptz := (p_state->>'closedAt')::timestamptz;
  v_remaining integer;
  v_full boolean;
  v_started text;
begin
  -- 名額（和 create_invite 同一個算法）與全站人數上限
  v_remaining := greatest((select c.invite_quota from public.app_config c) - private.invite_quota_used(p_user), 0);
  v_full := (select count(*) from public.user_profiles)
    + (select count(*) from public.invites i where i.status = 'pending' and i.expires_at > now())
    >= (select c.max_users from public.app_config c);

  -- 出現滿 7 天算自己收起，收起的時間是第 7 天（不是現在發現的時候），隔 30 天從那時起算
  if v_shown is not null and v_shown <= now() - interval '7 days' then
    v_closed := v_shown + interval '7 days';
    v_shown := null;
  end if;

  if v_remaining = 0 or v_full then
    if v_shown is not null then
      v_closed := now();
      v_shown := null;
    end if;
  elsif v_shown is null then
    if v_count = 0 then
      if exists (select 1 from public.cooks c
                  where c.user_id = p_user and c.status = 'published' and c.deleted_at is null) then
        v_started := 'first';
      end if;
    elsif v_count < 3
      and v_closed <= now() - interval '30 days'
      and not exists (select 1 from public.invites i
                       where i.invited_by = p_user and i.counts_toward_quota
                         and i.created_at > now() - interval '30 days')
      and exists (select 1 from public.cooks c
                   where c.user_id = p_user and c.status = 'published' and c.deleted_at is null
                     and c.published_at > now() - interval '24 hours') then
      v_started := 'again';
    end if;
    if v_started is not null then
      v_count := v_count + 1;
      v_shown := now();
    end if;
  end if;

  return jsonb_build_object(
    'state', jsonb_strip_nulls(jsonb_build_object(
      'schemaVersion', 1, 'appearances', v_count, 'shownAt', v_shown, 'closedAt', v_closed)),
    'show', v_shown is not null,
    'remaining', v_remaining,
    'started', v_started);
end;
$$;

--
-- Name: invite_quota_used(uuid); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.invite_quota_used(p_user uuid) RETURNS integer
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select count(*)::integer from public.invites i
  where i.invited_by = p_user and i.counts_toward_quota
    and (i.status = 'accepted' or (i.status = 'pending' and i.expires_at > now()));
$$;

--
-- Name: is_active_user(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.is_active_user() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select exists (
    select 1 from public.user_profiles
    where user_id = (select auth.uid()) and status = 'active'
  );
$$;

--
-- Name: is_blocked(uuid, uuid); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.is_blocked(p_a uuid, p_b uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select p_a is not null and p_b is not null and exists (
    select 1 from public.blocks b
    where (b.user_id = p_a and b.blocked_user_id = p_b) or (b.user_id = p_b and b.blocked_user_id = p_a)
  );
$$;

--
-- Name: is_dict_id(text); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.is_dict_id(value text) RETURNS boolean
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $_$
  select value ~ '^[a-z0-9]+(-[a-z0-9]+)*$';
$_$;

--
-- Name: is_friend(uuid, uuid); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.is_friend(p_a uuid, p_b uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select p_a is not null and p_b is not null and p_a <> p_b and exists (
    select 1 from public.friendships f
    where f.user_low_id = least(p_a, p_b) and f.user_high_id = greatest(p_a, p_b) and f.status = 'accepted'
  );
$$;

--
-- Name: is_friend_of_friend(uuid, uuid); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.is_friend_of_friend(p_a uuid, p_b uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select p_a is not null and p_b is not null and p_a <> p_b
    and not private.is_friend(p_a, p_b)
    and not private.is_blocked(p_a, p_b)
    and exists (
      select 1 from private.friend_ids(p_a) fa
      where fa in (select private.friend_ids(p_b))
    );
$$;

--
-- Name: is_my_invitee(uuid); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.is_my_invitee(p_user_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select exists (
    select 1 from public.invites i
    where i.invited_by = (select auth.uid()) and i.counts_toward_quota
      and i.status = 'accepted' and i.accepted_user_id = p_user_id
  );
$$;

--
-- Name: is_system_admin(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.is_system_admin() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select coalesce((select auth.jwt()) ->> 'aal', '') = 'aal2'
    and exists (
      select 1 from public.user_profiles
      where user_id = (select auth.uid()) and status = 'active' and role = 'system_admin'
    );
$$;

--
-- Name: keep_waiting(uuid, uuid, timestamp with time zone); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.keep_waiting(p_requester uuid, p_target uuid, p_expires_at timestamp with time zone) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO ''
    AS $$
  insert into public.friend_request_waiting as w (requester_id, target_id, requested_at, expires_at)
    values (p_requester, p_target, now(), p_expires_at)
    on conflict (requester_id, target_id) do update
      set requested_at = excluded.requested_at, expires_at = excluded.expires_at
      where w.expires_at <= now();
$$;

--
-- Name: last_friend_activity(uuid); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.last_friend_activity(p_user uuid) RETURNS timestamp with time zone
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select max(n.updated_at) from public.notifications n
  where n.user_id = p_user and n.type not in ('feedback_reply', 'system_alert', 'seasonal_draft', 'join_request', 'first_share');
$$;

--
-- Name: dish_name_suggestions; Type: TABLE; Schema: private; Owner: -
--

CREATE TABLE private.dish_name_suggestions (
    name_key text NOT NULL,
    kind text NOT NULL,
    dish_id text,
    new_name text,
    reason text NOT NULL,
    issue text,
    issue_dish_id text,
    model text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT dish_name_suggestions_check CHECK (((dish_id IS NULL) OR (kind = 'alias'::text))),
    CONSTRAINT dish_name_suggestions_check1 CHECK (((new_name IS NULL) OR (kind = 'new_dish'::text))),
    CONSTRAINT dish_name_suggestions_check2 CHECK (((issue IS NOT NULL) OR (kind <> 'alias'::text) OR (dish_id IS NOT NULL))),
    CONSTRAINT dish_name_suggestions_check3 CHECK (((issue IS NOT NULL) OR (kind <> 'new_dish'::text) OR (new_name IS NOT NULL))),
    CONSTRAINT dish_name_suggestions_check4 CHECK (((issue_dish_id IS NOT NULL) = (NOT (issue IS DISTINCT FROM 'taken'::text)))),
    CONSTRAINT dish_name_suggestions_issue_check CHECK ((issue = ANY (ARRAY['invalid'::text, 'taken'::text, 'conflict'::text, 'broad'::text]))),
    CONSTRAINT dish_name_suggestions_kind_check CHECK ((kind = ANY (ARRAY['alias'::text, 'new_dish'::text, 'too_broad'::text, 'not_dish'::text]))),
    CONSTRAINT dish_name_suggestions_model_check CHECK (((char_length(model) >= 1) AND (char_length(model) <= 80))),
    CONSTRAINT dish_name_suggestions_new_name_check CHECK (((char_length(new_name) >= 1) AND (char_length(new_name) <= 10))),
    CONSTRAINT dish_name_suggestions_reason_check CHECK ((char_length(reason) <= 60))
);

--
-- Name: live_dish_suggestions(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.live_dish_suggestions() RETURNS SETOF private.dish_name_suggestions
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  select s.* from private.dish_name_suggestions s
  where not exists (select 1 from public.dishes d where d.id in (s.dish_id, s.issue_dish_id) and d.deprecated)
    and (s.new_name is null or s.issue is not distinct from 'taken' or private.match_dish(s.new_name) is null)
$$;

--
-- Name: log_dead_background_job(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.log_dead_background_job() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform private.log_error(
    'edge_function',
    'background_job_dead',
    new.kind || ':' || coalesce(nullif(left(regexp_replace(lower(coalesce(new.last_error, '')), '[^a-z0-9_]', '_', 'g'), 40), ''), 'unknown'),
    'warning'
  );
  return new;
end;
$$;

--
-- Name: log_error(text, text, text, text, text, text); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.log_error(p_source text, p_kind text, p_location text, p_severity text, p_app_version text DEFAULT NULL::text, p_platform text DEFAULT NULL::text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_updated integer;
begin
  -- 同時送出同一種錯誤時排隊，才不會各記一筆
  perform pg_advisory_xact_lock(hashtextextended(
    concat_ws('|', p_source, p_kind, p_location, p_severity, p_app_version, p_platform), 0));

  update public.error_logs
    set count = count + 1, last_at = now()
    where id = (
      select id from public.error_logs
      where source = p_source and kind = p_kind and location = p_location and severity = p_severity
        and app_version is not distinct from p_app_version
        and platform is not distinct from p_platform
        and first_at > now() - interval '1 hour'
      order by first_at desc
      limit 1
    );
  get diagnostics v_updated = row_count;

  if v_updated = 0 then
    insert into public.error_logs (source, kind, location, severity, app_version, platform)
      values (p_source, p_kind, p_location, p_severity, p_app_version, p_platform);
  end if;
end;
$$;

--
-- Name: match_children(uuid[]); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.match_children(p_ids uuid[]) RETURNS SETOF uuid
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  select v.id from public.versions v where v.branched_from_version_id = any (p_ids)
  union
  select c.version_id from public.cooks sc
    join public.cook_sources s on s.source_cook_id = sc.id and s.kind in ('continue', 'adopt')
    join public.cooks c on c.id = s.cook_id
    where sc.version_id = any (p_ids) and c.status = 'published' and c.version_id is not null
  union
  select c.version_id from public.cooks c
    where c.wish_id = any (p_ids) and c.status = 'published' and c.version_id is not null
  union
  select c.version_id from public.wishes w join public.cooks c on c.id = w.cooked_cook_id
    where w.id = any (p_ids) and c.status = 'published' and c.version_id is not null
  union
  select w.id from public.cooks sc join public.wishes w on w.source_cook_id = sc.id
    where sc.version_id = any (p_ids)
  union
  select w.id from public.wishes w where w.source_wish_id = any (p_ids);
$$;

--
-- Name: match_dish(text); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.match_dish(p_title text) RETURNS text
    LANGUAGE plpgsql STABLE
    SET search_path TO ''
    AS $$
declare
  v_term text := private.normalize_term(btrim(coalesce(p_title, '')));
  v_id text;
  v_next text;
  v_hops integer := 0;
begin
  if v_term = '' then
    return null;
  end if;
  select d.id into v_id from public.dishes d
    where d.match_terms @> array[v_term]
    order by d.deprecated, d.id
    limit 1;
  while v_id is not null and v_hops < 5 loop
    select d.replaced_by into v_next from public.dishes d
      where d.id = v_id and d.deprecated and d.replaced_by is not null;
    exit when v_next is null;
    v_id := v_next;
    v_hops := v_hops + 1;
  end loop;
  return v_id;
end;
$$;

--
-- Name: match_dish_ending(text); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.match_dish_ending(p_text text) RETURNS TABLE(dish_id text, term_length integer)
    LANGUAGE plpgsql STABLE
    SET search_path TO ''
    AS $$
declare
  -- 拉丁字母（含越南文等加符號的）
  c_latin constant text := '[a-z\u00df-\u024f\u1e00-\u1eff]';
  -- 標點與表情符號換成空白，才看得出英文的字從哪裡開始
  v_text text := btrim(regexp_replace(lower(normalize(coalesce(p_text, ''), NFKC)), '[^[:alnum:]]+', ' ', 'g'));
  v_id text;
  v_length integer;
  v_next text;
  v_hops integer := 0;
begin
  select d.id, char_length(t.term) into v_id, v_length
    from generate_series(1, char_length(v_text)) i
    cross join lateral (select replace(substr(v_text, i), ' ', '') as term) t
    join public.dishes d on d.match_terms @> array[t.term]
    where substr(v_text, i, 1) <> ' '
      -- 前一個字也是字母：在英文字的中間（pan|cake），不算
      and not (i > 1 and substr(v_text, i, 1) ~ c_latin and substr(v_text, i - 1, 1) ~ c_latin)
      and (char_length(t.term) >= 3 or private.normalize_term(d.name) = t.term)
      and (not d.deprecated or d.replaced_by is not null)
    order by char_length(t.term) desc, d.deprecated, d.id
    limit 1;
  while v_id is not null and v_hops < 5 loop
    select d.replaced_by into v_next from public.dishes d
      where d.id = v_id and d.deprecated and d.replaced_by is not null;
    exit when v_next is null;
    v_id := v_next;
    v_hops := v_hops + 1;
  end loop;
  return query select d.id, v_length from public.dishes d where d.id = v_id and not d.deprecated;
end;
$$;

--
-- Name: match_dish_suffix(text); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.match_dish_suffix(p_title text) RETURNS text
    LANGUAGE plpgsql STABLE
    SET search_path TO ''
    AS $_$
declare
  c_symbol constant text := '[[:punct:]|+~=<>×→^`$]+';
  v_title text := lower(normalize(coalesce(p_title, ''), NFKC));
  v_bare text := regexp_replace(v_title, '\([^()]*\)|\[[^][]*\]|\{[^{}]*\}|【[^【】]*】|〔[^〔〕]*〕', ' ', 'g');
  v_text text;
  v_segments text[];
  v_segment text;
  v_id text;
  v_length integer;
  v_ids text[];
begin
  -- 先看括號外面；外面沒有菜名（「晚餐（滷肉飯）」）才把括號當成一般的符號，連裡面一起看
  foreach v_text in array case when v_bare = v_title then array[v_title] else array[v_bare, v_title] end loop
    v_segments := array(
      select s.segment from regexp_split_to_table(v_text, c_symbol) with ordinality s(segment, n)
      where s.segment ~ '[[:alnum:]]' order by s.n);
    continue when cardinality(v_segments) = 0;

    -- 對到的詞跨過符號（「戚風-蛋糕」是戚風蛋糕）：切開反而會認錯，照整個菜名的結尾
    select e.dish_id, e.term_length into v_id, v_length from private.match_dish_ending(v_text) e;
    if v_length > char_length(private.clean_dish_title(v_segments[cardinality(v_segments)])) then
      return v_id;
    end if;

    v_ids := '{}';
    foreach v_segment in array v_segments loop
      v_id := (select d.id from public.dishes d where d.id = private.match_dish(v_segment) and not d.deprecated);
      if v_id is null then
        select e.dish_id into v_id from private.match_dish_ending(v_segment) e;
      end if;
      if v_id is not null then
        v_ids := v_ids || v_id;
      else
        -- 整段的結尾對不到，再依空白切（「滷肉飯 v3」「番茄炒蛋 第二次挑戰」）；英文字之間的空白不切
        v_ids := v_ids || array(
          select e.dish_id
          from regexp_split_to_table(regexp_replace(v_segment, '([a-z0-9])\s+(?=[a-z0-9])', '\1_', 'g'), '\s+') w(word)
          cross join lateral private.match_dish_ending(w.word) e);
      end if;
    end loop;
    v_ids := array(select distinct x.id from unnest(v_ids) x(id));
    if cardinality(v_ids) > 0 then
      return case when cardinality(v_ids) = 1 then v_ids[1] end; -- 兩道以上：分不出主角，留給 AI
    end if;
  end loop;
  return null;
end;
$_$;

--
-- Name: match_has_source(uuid[], uuid); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.match_has_source(p_keys uuid[], p_user uuid) RETURNS boolean
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  select exists (select 1 from public.ancestors a where a.id = any (p_keys))
      or exists (select 1 from public.versions v where v.id = any (p_keys) and v.user_id is distinct from p_user)
      or exists (select 1 from public.wishes w where w.id = any (p_keys) and w.user_id is distinct from p_user);
$$;

--
-- Name: match_items; Type: TABLE; Schema: private; Owner: -
--

CREATE TABLE private.match_items (
    cook_id uuid,
    wish_id uuid,
    user_id uuid,
    title_key text,
    title_dish text,
    source_keys uuid[] NOT NULL,
    has_source boolean NOT NULL,
    CONSTRAINT match_items_check CHECK ((num_nonnulls(cook_id, wish_id) = 1))
);

--
-- Name: match_pairs(private.match_items[], uuid[]); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.match_pairs(p_items private.match_items[], p_users uuid[] DEFAULT NULL::uuid[]) RETURNS TABLE(cook_id uuid, wish_id uuid, other_cook_id uuid, other_wish_id uuid, by_source boolean)
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  with x as materialized (
    select i.* from unnest(p_items) i
  ),
  hit as (
    select x.cook_id as xc, x.wish_id as xw, m.cook_id as mc, m.wish_id as mw, m.user_id, true as src
    from x
    -- offset 0：一筆一筆用來源的索引找。不這樣寫，比的筆數多時規劃器會把整張表逐筆比一次
    cross join lateral (select i.* from private.match_items i where i.source_keys && x.source_keys offset 0) m
    union all
    select x.cook_id, x.wish_id, m.cook_id, m.wish_id, m.user_id, false
    from x join private.match_items m on m.title_key = x.title_key
    union all
    select x.cook_id, x.wish_id, m.cook_id, m.wish_id, m.user_id, false
    from x join private.match_items m on m.title_dish = x.title_dish
    where not (x.has_source and m.has_source)
  )
  select h.xc, h.xw, h.mc, h.mw, bool_or(h.src)
  from hit h
  where (h.xc, h.xw) is distinct from (h.mc, h.mw)
    and (p_users is null or h.user_id = any (p_users))
  group by h.xc, h.xw, h.mc, h.mw;
$$;

--
-- Name: match_parents(uuid[]); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.match_parents(p_ids uuid[]) RETURNS SETOF uuid
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  select v.branched_from_version_id from public.versions v
    where v.id = any (p_ids) and v.branched_from_version_id is not null
  union
  select s.ancestor_id from public.cooks c join public.cook_sources s on s.cook_id = c.id
    where c.version_id = any (p_ids) and c.status = 'published' and s.kind = 'ancestor'
  union
  select sc.version_id from public.cooks c
    join public.cook_sources s on s.cook_id = c.id and s.kind in ('continue', 'adopt')
    join public.cooks sc on sc.id = s.source_cook_id
    where c.version_id = any (p_ids) and c.status = 'published' and sc.version_id is not null
  union
  -- 從想做寫出來的紀錄，跟著那則想做的來源
  select c.wish_id from public.cooks c
    where c.version_id = any (p_ids) and c.status = 'published' and c.wish_id is not null
  union
  select w.id from public.cooks c join public.wishes w on w.cooked_cook_id = c.id
    where c.version_id = any (p_ids) and c.status = 'published'
  union
  select w.ancestor_id from public.wishes w where w.id = any (p_ids) and w.ancestor_id is not null
  union
  select w.source_wish_id from public.wishes w where w.id = any (p_ids) and w.source_wish_id is not null
  union
  select sc.version_id from public.wishes w join public.cooks sc on sc.id = w.source_cook_id
    where w.id = any (p_ids) and sc.version_id is not null;
$$;

--
-- Name: match_source_keys(uuid[]); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.match_source_keys(p_ids uuid[]) RETURNS uuid[]
    LANGUAGE plpgsql STABLE
    SET search_path TO ''
    AS $$
declare
  v_all uuid[] := p_ids;
  v_next uuid[] := p_ids;
begin
  loop
    v_next := array(select p.id from private.match_parents(v_next) p(id) where p.id <> all (v_all));
    exit when cardinality(v_next) = 0;
    v_all := v_all || v_next;
  end loop;
  return v_all;
end;
$$;

--
-- Name: match_terms(text, text[]); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.match_terms(p_name text, p_aliases text[]) RETURNS text[]
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$
  select array(
    select distinct private.normalize_term(t)
    from unnest(array[p_name] || p_aliases) t
    order by 1
  );
$$;

--
-- Name: match_title_dish(text); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.match_title_dish(p_title text) RETURNS text
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  select coalesce(private.match_dish(p_title), private.match_dish(private.clean_dish_title(p_title)));
$$;

--
-- Name: match_title_key(text); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.match_title_key(p_title text) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$
  select nullif(private.clean_dish_title(p_title), '');
$$;

--
-- Name: moment_cover(uuid); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.moment_cover(p_cook_id uuid) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select ph.thumb_path from public.photos ph
  where ph.owner_type = 'cook' and ph.owner_id = p_cook_id
  order by ph.sort_order
  limit 1;
$$;

--
-- Name: moment_name(uuid, uuid); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.moment_name(p_viewer uuid, p_user uuid) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select i.display_name from public.user_identities i
  where i.user_id = p_user and private.identity_level(p_viewer, p_user) <> 'anonymous';
$$;

--
-- Name: mutual_friends(uuid, uuid[]); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.mutual_friends(p_viewer uuid, p_others uuid[]) RETURNS TABLE(other_id uuid, mutual_ids uuid[], mutual_names text[], more_mutuals boolean)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  with pairs as materialized (
    select o.id as other_id, mf.id as mutual_id
    from (select distinct x from unnest(p_others) x) o(id)
    cross join lateral private.friend_ids(o.id) mf(id)
    where private.is_friend(p_viewer, mf.id)
      and not private.is_blocked(p_viewer, mf.id)
      and not private.is_blocked(o.id, mf.id)
      and exists (select 1 from public.user_profiles up where up.user_id = mf.id and up.status = 'active')
  ),
  ranked as materialized (
    select m.mutual_id,
           (select count(*)
            from private.friend_ids(m.mutual_id) ff(id)
            where ff.id in (select private.friend_ids(p_viewer))) as shared
    from (select distinct p.mutual_id from pairs p) m
  )
  select p.other_id,
         (array_agg(i.user_id order by r.shared desc, i.display_name, i.user_id))[1:2],
         (array_agg(i.display_name order by r.shared desc, i.display_name, i.user_id))[1:2],
         count(*) > 2
  from pairs p
  join ranked r on r.mutual_id = p.mutual_id
  join public.user_identities i on i.user_id = p.mutual_id
  group by p.other_id;
$$;

--
-- Name: new_friend_code(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.new_friend_code() RETURNS text
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
declare
  v_alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  v_code text := '';
  v_byte integer;
begin
  while char_length(v_code) < 6 loop
    v_byte := get_byte(extensions.gen_random_bytes(1), 0);
    if v_byte < 248 then -- 248 = 31 * 8，超過的丟掉
      v_code := v_code || substr(v_alphabet, (v_byte % 31) + 1, 1);
    end if;
  end loop;
  return v_code;
end;
$$;

--
-- Name: new_invite_token(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.new_invite_token() RETURNS text
    LANGUAGE sql
    SET search_path TO ''
    AS $$
  select translate(rtrim(encode(extensions.gen_random_bytes(32), 'base64'), '='), '+/', '-_');
$$;

--
-- Name: normalize_term(text); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.normalize_term(value text) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$
  select lower(regexp_replace(normalize(value, NFKC), '\s+', '', 'g'));
$$;

--
-- Name: notification_reaction_kinds(uuid, uuid, uuid[]); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.notification_reaction_kinds(p_viewer uuid, p_post_id uuid, p_actor_ids uuid[]) RETURNS text[]
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select coalesce((
    select array_agg(distinct r.kind order by r.kind)
    from public.reactions r
    where r.post_id = p_post_id
      and r.user_id = any (p_actor_ids)
      and not private.is_blocked(p_viewer, r.user_id)
  ), '{}');
$$;

--
-- Name: notifications_before_insert(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.notifications_before_insert() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if not private.notify_enabled(new.user_id, new.type) then
    return null;
  end if;
  if cardinality(new.actor_ids) > 0 and (
    new.user_id = any (new.actor_ids)
    or exists (select 1 from unnest(new.actor_ids) a where private.is_blocked(new.user_id, a))
  ) then
    return null;
  end if;
  return new;
end;
$$;

--
-- Name: notify_cook_published(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.notify_cook_published() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  r record;
begin
  for r in
    select s.kind, s.source_cook_id, u.user_id as owner_id
    from public.cook_sources s
    join public.cooks u on u.id = s.source_cook_id
    where s.cook_id = new.id and s.kind in ('continue', 'adopt')
      and u.status = 'published' and u.deleted_at is null and u.purged_at is null
      and u.user_id is not null and u.user_id <> new.user_id
  loop
    if private.can_view_cook(r.owner_id, new.id) then
      insert into public.notifications (user_id, type, actor_ids, post_id, target_cook_id)
        values (r.owner_id, case r.kind when 'continue' then 'continued_your_cook' else 'adopted_your_cook' end,
                array[new.user_id], r.source_cook_id, new.id);
    end if;
  end loop;
  return null;
end;
$$;

--
-- Name: notify_enabled(uuid, text); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.notify_enabled(p_user uuid, p_type text) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select coalesce((
    select case
      when p_type = 'comment_reaction' then coalesce(s.notify ->> 'comment_reaction', s.notify ->> 'comment')
      when p_type = 'thread_reply' then coalesce(s.notify ->> 'comment_reply', s.notify ->> 'comment')
      else s.notify ->> p_type
    end::boolean
    from public.user_settings s where s.user_id = p_user
  ), true);
$$;

--
-- Name: notify_first_share(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.notify_first_share() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  insert into private.first_share_notified (user_id) values (new.user_id) on conflict do nothing;
  if not found then
    return null;
  end if;
  -- 「不看他的動態」的好友不通知；關掉這一類、封鎖由 notifications 的觸發器擋
  insert into public.notifications (user_id, type, actor_ids, post_id)
    select f.friend_id, 'first_share', array[new.user_id], new.id
    from (
      select case when x.user_low_id = new.user_id then x.user_high_id else x.user_low_id end as friend_id
      from public.friendships x
      where x.status = 'accepted' and new.user_id in (x.user_low_id, x.user_high_id)
    ) f
    where private.can_view_cook(f.friend_id, new.id)
      and not exists (
        select 1 from public.friend_preferences fp
        where fp.user_id = f.friend_id and fp.friend_id = new.user_id and fp.mute_feed
      );
  return null;
end;
$$;

--
-- Name: notify_merge(uuid, text, uuid, uuid); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.notify_merge(p_user uuid, p_type text, p_post_id uuid, p_actor uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_minutes integer;
  v_id uuid;
  v_actors uuid[];
  v_count integer;
begin
  if not private.notify_enabled(p_user, p_type) then
    return;
  end if;
  select c.notification_merge_minutes into v_minutes from public.app_config c;
  select n.id, n.actor_ids, n.actor_count into v_id, v_actors, v_count
  from public.notifications n
  where n.user_id = p_user and n.type = p_type and n.post_id = p_post_id
    and n.read_at is null
    and n.updated_at > now() - make_interval(mins => coalesce(v_minutes, 10))
  order by n.updated_at desc
  limit 1
  for update;

  if found then
    update public.notifications n set
      actor_ids = case
        when p_actor = any (v_actors) then v_actors
        else (array[p_actor] || v_actors)[1:3]
      end,
      actor_count = case when p_actor = any (v_actors) then v_count else v_count + 1 end,
      item_count = n.item_count + 1,
      updated_at = now()
    where n.id = v_id;
  else
    insert into public.notifications (user_id, type, actor_ids, actor_count, item_count, post_id)
    values (p_user, p_type, array[p_actor], 1, 1, p_post_id);
  end if;
end;
$$;

--
-- Name: notify_wish_shared(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.notify_wish_shared() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_owner uuid;
begin
  if not new.shared_to_feed or new.deleted_at is not null then
    return null;
  end if;
  if tg_op = 'UPDATE' and old.shared_to_feed then
    return null;
  end if;

  if new.source_cook_id is not null then
    select c.user_id into v_owner from public.cooks c
      where c.id = new.source_cook_id and c.status = 'published' and c.deleted_at is null and c.purged_at is null;
    if v_owner is not null and v_owner <> new.user_id and private.is_friend(v_owner, new.user_id)
       and not exists (
         select 1 from public.notifications n
         where n.user_id = v_owner and n.type = 'wish_your_cook' and n.post_id = new.source_cook_id and n.actor_ids = array[new.user_id]
       ) then
      insert into public.notifications (user_id, type, actor_ids, post_id)
        values (v_owner, 'wish_your_cook', array[new.user_id], new.source_cook_id);
    end if;
  end if;

  if new.source_wish_id is not null then
    select sw.user_id into v_owner from public.wishes sw
      where sw.id = new.source_wish_id and sw.shared_to_feed and sw.deleted_at is null;
    if v_owner is not null and v_owner <> new.user_id and private.is_friend(v_owner, new.user_id)
       and not exists (
         select 1 from public.notifications n
         where n.user_id = v_owner and n.type = 'wish_your_cook' and n.post_id = new.source_wish_id and n.actor_ids = array[new.user_id]
       ) then
      insert into public.notifications (user_id, type, actor_ids, post_id)
        values (v_owner, 'wish_your_cook', array[new.user_id], new.source_wish_id);
    end if;
  end if;
  return null;
end;
$$;

--
-- Name: pending_dish_names(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.pending_dish_names() RETURNS TABLE(name_key text, name text)
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  select r.name_key, r.name from private.reviewable_dish_names() r
  where r.review_status = 'new'
    and not exists (select 1 from private.live_dish_suggestions() s where s.name_key = r.name_key)
$$;

--
-- Name: perf_rating(text, double precision); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.perf_rating(p_metric text, p_value double precision) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$
  select case when p_value <= t.good then 'good' when p_value <= t.fair then 'fair' else 'poor' end
  from (values
    ('app_ready', 2500, 4000), ('nav', 1000, 2500),
    ('lcp', 2500, 4000), ('inp', 200, 500), ('cls', 0.1, 0.25), ('fcp', 1800, 3000), ('ttfb', 800, 1800),
    ('screen_inp', 200, 500), ('screen_cls', 0.1, 0.25)
  ) t (metric, good, fair)
  where t.metric = p_metric
$$;

--
-- Name: photo_edit_schema(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.photo_edit_schema() RETURNS json
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$
  select '{
    "type": "object",
    "required": ["schemaVersion", "filter", "strength"],
    "additionalProperties": false,
    "properties": {
      "schemaVersion": { "enum": [1] },
      "filter": { "enum": ["original", "auto", "bright", "fresh", "warm", "rich"] },
      "strength": { "type": "integer", "minimum": 0, "maximum": 100 },
      "crop": {
        "type": "object",
        "required": ["cx", "cy", "zoom"],
        "additionalProperties": false,
        "properties": {
          "cx": { "type": "number", "minimum": 0, "maximum": 1 },
          "cy": { "type": "number", "minimum": 0, "maximum": 1 },
          "zoom": { "type": "number", "minimum": 1, "maximum": 2 }
        }
      }
    }
  }'::json
$$;

--
-- Name: photos_before_write(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.photos_before_write() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_path text;
  v_cook_user uuid;
  v_max integer;
begin
  new.updated_at := now();
  perform private.assert_text_limit('photo_caption', new.caption);

  if tg_op = 'UPDATE' then
    new.created_at := old.created_at;
    -- 歸屬與檔案建立後不能改，只能改順序與標註
    if new.user_id <> old.user_id or new.owner_type <> old.owner_type or new.owner_id <> old.owner_id
       or new.storage_path <> old.storage_path or new.feed_path <> old.feed_path or new.thumb_path <> old.thumb_path then
      raise exception 'photo_immutable' using errcode = '23514';
    end if;
    return new;
  end if;

  if new.owner_type = 'cook' then
    select c.user_id into v_cook_user from public.cooks c where c.id = new.owner_id for update;
    if not found or v_cook_user is distinct from new.user_id then
      raise exception 'photo_owner_not_found' using errcode = '23503',
        hint = '紀錄不存在，或不是自己的';
    end if;
    select c.max_photos_per_cook into v_max from public.app_config c;
    if (select count(*) from public.photos p where p.owner_type = 'cook' and p.owner_id = new.owner_id) >= v_max then
      raise exception 'photo_limit_reached' using errcode = '23514',
        detail = format('limit %s', v_max);
    end if;
  end if;

  -- 上傳完成才建立資料列：檔案都要已經在 Storage 裡
  foreach v_path in array array[new.storage_path, new.feed_path, new.thumb_path] loop
    if not exists (select 1 from storage.objects o where o.bucket_id = 'photos' and o.name = v_path) then
      raise exception 'photo_file_missing: %', v_path using errcode = '23503';
    end if;
  end loop;
  return new;
end;
$$;

--
-- Name: product_event_names(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.product_event_names() RETURNS text[]
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$
  select array['app.open', 'screen.view', 'cook.start', 'cook.photos_picked', 'cook.publish', 'cook.abandon', 'cook.draft_saved', 'cook.draft_published', 'cook.edited', 'cook.starred', 'cook.deleted', 'cook.restored', 'version.branched', 'link.pasted', 'share_in.received', 'wish.add', 'wish.cooked', 'wish.marked_done', 'wish.deleted', 'wish_collection.created', 'wish_collection.deleted', 'wish_collection.items_changed', 'friend.added', 'friend.muted', 'friend.removed', 'friend.blocked', 'friend.suggestion_dismissed', 'welcome.hidden', 'invite.created', 'invite.shared', 'suggestion_card.shown', 'suggestion_card.closed', 'invite_card.shown', 'invite_card.closed', 'prompt_card.shown', 'prompt_card.closed', 'social.reaction', 'social.comment', 'social.comment_deleted', 'social.reactors_opened', 'social.comment_reaction', 'notification.opened', 'push.ask', 'push.permission', 'push.toggled', 'push.open', 'feed.end_reached', 'feed.new_loaded', 'feed_recap.shown', 'feed_recap.opened', 'seasonal.shown', 'seasonal.opened', 'seasonal.past_opened', 'seasonal.item_opened', 'seasonal.link_opened', 'public_share.enabled', 'public_share.shared', 'public_share.stopped', 'join_request.handled', 'onboarding.step', 'footprint.shared', 'cook_card.shared', 'profile_card.shared', 'feedback.sent', 'settings.changed', 'error']
$$;

--
-- Name: prompt_card_next(uuid, jsonb, jsonb, text, boolean); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.prompt_card_next(p_user uuid, p_state jsonb, p_invite jsonb, p_kind text, p_asked boolean) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_state jsonb := p_state;
  v_card jsonb := p_state->p_kind;
  v_count integer := coalesce((p_state->p_kind->>'appearances')::integer, 0);
  v_shown timestamptz := (p_state->p_kind->>'shownAt')::timestamptz;
  v_closed timestamptz := (p_state->p_kind->>'closedAt')::timestamptz;
  v_opens integer := coalesce((p_state->>'opens')::integer, 0);
  v_opened timestamptz := (p_state->>'openedAt')::timestamptz;
  v_expired boolean := false;
  v_show boolean;
begin
  -- 「打開過至少 3 次」：相隔 30 分鐘以上算另一次；數到 3 就不再寫
  if p_kind = 'install' and v_opens < 3 and (v_opened is null or v_opened <= now() - interval '30 minutes') then
    v_opens := v_opens + 1;
    v_state := v_state || jsonb_build_object('opens', v_opens, 'openedAt', now());
  end if;

  -- 出現滿 7 天沒按就自己收起，收起的時間是第 7 天
  if v_shown is not null and v_shown <= now() - interval '7 days' then
    v_closed := v_shown + interval '7 days';
    v_shown := null;
    v_expired := true;
  end if;

  -- 這支手機問過推播、帳號裡卻沒有紀錄（這個功能上線前按過「先不要」）：當成剛剛收起
  if p_kind = 'push' and p_asked and v_card is null then
    v_count := 1;
    v_closed := now();
  end if;

  v_show := v_shown is not null;
  if not v_show
     -- 邀請朋友卡片正在的時候不開始新的一次（同一次只放一張，免得還沒看到就開始算 7 天）
     and not coalesce((p_invite->>'shownAt')::timestamptz > now() - interval '7 days', false)
     -- 只在朋友剛回應你的時候提
     and coalesce(private.last_friend_activity(p_user) >= now() - interval '3 days', false) then
    if v_count = 0 then
      v_show := p_kind = 'push' or (v_opens >= 3 and exists (
        select 1 from public.user_profiles u where u.user_id = p_user and u.created_at <= now() - interval '3 days'));
    elsif v_count = 1 then
      v_show := v_closed <= now() - interval '30 days';
    end if;
  end if;

  if v_count > 0 or v_card is not null then
    v_state := v_state || jsonb_build_object(p_kind, jsonb_strip_nulls(jsonb_build_object(
      'appearances', v_count, 'shownAt', v_shown, 'closedAt', v_closed)));
  end if;

  return jsonb_build_object('state', v_state, 'show', v_show, 'expired', v_expired);
end;
$$;

--
-- Name: public_share_cook(text); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.public_share_cook(p_token text) RETURNS TABLE(cook_id uuid, user_id uuid, og_image_id uuid)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select c.id, c.user_id, s.og_image_id
  from public.share_links s
  join public.cooks c on c.id = s.cook_id and c.user_id = s.user_id
  join public.user_profiles up on up.user_id = c.user_id and up.status = 'active'
  where s.token = p_token
    and s.revoked_at is null
    and c.status = 'published'
    and c.visibility = 'friends'
    and c.deleted_at is null
    and c.purged_at is null;
$$;

--
-- Name: publish_seasonal_card(timestamp with time zone); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.publish_seasonal_card(p_now timestamp with time zone DEFAULT now()) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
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

--
-- Name: purge_background_jobs(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.purge_background_jobs() RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO ''
    AS $$
  delete from public.background_jobs
  where (status = 'done' and updated_at < now() - interval '7 days')
     or (status = 'dead' and updated_at < now() - interval '30 days');
$$;

--
-- Name: purge_deleted_cooks(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.purge_deleted_cooks() RETURNS void
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
declare
  v_cook record;
begin
  for v_cook in
    select c.id, c.version_id from public.cooks c
    where c.deleted_at < now() - make_interval(days => (select a.soft_delete_retention_days from public.app_config a))
      and c.purged_at is null
  loop
    if private.cook_is_referenced(v_cook.id) then
      update public.versions v set starred_cook_id = null where v.starred_cook_id = v_cook.id;
      delete from public.photos p where p.owner_type = 'cook' and p.owner_id = v_cook.id;
      delete from public.cook_diffs d where d.cook_id = v_cook.id;
      update public.cooks c set title = '', subtitle = null, body = null, purged_at = now() where c.id = v_cook.id;
    else
      delete from public.cooks c where c.id = v_cook.id;
      if v_cook.version_id is not null then
        perform private.drop_version_if_empty(v_cook.version_id);
      end if;
    end if;
  end loop;
end;
$$;

--
-- Name: purge_deleted_wish_collections(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.purge_deleted_wish_collections() RETURNS void
    LANGUAGE sql
    SET search_path TO ''
    AS $$
  delete from public.wish_collections c
  where c.deleted_at < now() - make_interval(days => (select a.soft_delete_retention_days from public.app_config a));
$$;

--
-- Name: purge_deleted_wishes(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.purge_deleted_wishes() RETURNS void
    LANGUAGE sql
    SET search_path TO ''
    AS $$
  delete from public.wishes w
  where w.deleted_at < now() - make_interval(days => (select a.soft_delete_retention_days from public.app_config a));
$$;

--
-- Name: purge_old_ai_usage(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.purge_old_ai_usage() RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO ''
    AS $$
  delete from public.ai_rate_counters where window_start < now() - interval '2 days';
  delete from public.ai_usage_records where created_at < now() - interval '13 months';
$$;

--
-- Name: purge_old_cron_runs(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.purge_old_cron_runs() RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_count integer;
begin
  delete from cron.job_run_details where end_time < now() - interval '7 days';
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

--
-- Name: purge_old_error_logs(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.purge_old_error_logs() RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_count integer;
begin
  delete from public.error_logs where last_at < now() - interval '90 days';
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

--
-- Name: purge_old_join_requests(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.purge_old_join_requests() RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO ''
    AS $$
  delete from public.join_requests r where r.created_at < now() - interval '30 days';
  delete from public.join_request_attempts a where a.created_at < now() - interval '1 day';
$$;

--
-- Name: purge_old_notifications(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.purge_old_notifications() RETURNS void
    LANGUAGE sql
    SET search_path TO ''
    AS $$
  delete from public.notifications n where n.updated_at < now() - interval '90 days';
$$;

--
-- Name: purge_old_perf_samples(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.purge_old_perf_samples() RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO ''
    AS $$
  delete from public.perf_samples s
  where s.created_at < now() - interval '90 days'
    and (s.created_at at time zone 'Asia/Taipei')::date <= (select max(d.day) from public.perf_daily d);
$$;

--
-- Name: purge_old_product_events(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.purge_old_product_events() RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO ''
    AS $$
  delete from public.product_events e
  where e.at < now() - interval '13 months'
    and to_char(e.at at time zone 'Asia/Taipei', 'YYYY-MM') <= coalesce((select max(m.month) from public.product_metrics_monthly m), '');
$$;

--
-- Name: purge_stale_drafts(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.purge_stale_drafts() RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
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

--
-- Name: purge_unclaimed_accounts(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.purge_unclaimed_accounts() RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO ''
    AS $$
  delete from auth.users u
  where u.created_at < now() - interval '24 hours'
    and coalesce(u.raw_app_meta_data -> 'providers', '[]'::jsonb) ? 'google'
    and not exists (select 1 from public.user_profiles p where p.user_id = u.id);
$$;

--
-- Name: refresh_match_items(uuid[]); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.refresh_match_items(p_ids uuid[]) RETURNS void
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
declare
  v_all uuid[] := array(select distinct i.id from unnest(p_ids) i(id) where i.id is not null);
  v_next uuid[] := v_all;
begin
  while cardinality(v_next) > 0 loop
    v_next := array(select c.id from private.match_children(v_next) c(id) where c.id <> all (v_all));
    v_all := v_all || v_next;
  end loop;

  insert into private.match_items as old (cook_id, user_id, title_key, title_dish, source_keys, has_source)
  select c.id, c.user_id, private.match_title_key(c.title), private.match_title_dish(c.title), k.keys,
         private.match_has_source(k.keys, v.user_id)
  from public.versions v
  cross join lateral (select private.match_source_keys(array[v.id]) as keys) k
  join public.cooks c on c.version_id = v.id and c.status = 'published'
  where v.id = any (v_all)
  order by c.id
  on conflict (cook_id) do update set
    user_id = excluded.user_id, title_key = excluded.title_key, title_dish = excluded.title_dish,
    source_keys = excluded.source_keys, has_source = excluded.has_source;

  insert into private.match_items as old (wish_id, user_id, title_key, title_dish, source_keys, has_source)
  select w.id, w.user_id, private.match_title_key(w.title), private.match_title_dish(w.title), k.keys,
         private.match_has_source(k.keys, w.user_id)
  from public.wishes w
  cross join lateral (select private.match_source_keys(array[w.id]) as keys) k
  where w.id = any (v_all)
  order by w.id
  on conflict (wish_id) do update set
    user_id = excluded.user_id, title_key = excluded.title_key, title_dish = excluded.title_dish,
    source_keys = excluded.source_keys, has_source = excluded.has_source;
end;
$$;

--
-- Name: refresh_unmatched_dish_names(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.refresh_unmatched_dish_names() RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  with cook_names as (
    select c.user_id, btrim(c.title) as title, s.name as suggested, c.published_at as at
    from public.cooks c
    join public.versions v on v.id = c.version_id
    left join private.version_suggested_names s on s.version_id = v.id
    where v.dish_id is null and c.status = 'published' and c.deleted_at is null and c.purged_at is null
      and c.user_id is not null and btrim(c.title) <> ''
  ), suggested as (
    select distinct on (lower(n.title)) lower(n.title) as title_key, n.suggested
    from cook_names n where n.suggested is not null
    order by lower(n.title), n.at desc, n.suggested
  ), names as (
    select n.user_id, coalesce(n.suggested, n.title) as name, n.suggested, n.at from cook_names n
    union all
    select w.user_id, coalesce(s.suggested, btrim(w.title)), s.suggested, w.created_at
    from public.wishes w
    left join suggested s on s.title_key = lower(btrim(w.title))
    left join public.cooks sc on sc.id = w.source_cook_id
    left join public.wishes sw on sw.id = w.source_wish_id
    where w.dish_id is null and w.deleted_at is null and btrim(w.title) <> ''
      and (w.source_cook_id is null or lower(btrim(w.title)) <> lower(btrim(sc.title)))
      and (w.source_wish_id is null or lower(btrim(w.title)) <> lower(btrim(sw.title)))
  ), agg as (
    select lower(btrim(n.name)) as name_key,
           (array_agg(btrim(n.name) order by n.at desc))[1] as name,
           (array_agg(btrim(n.suggested) order by n.at desc) filter (where n.suggested is not null))[1] as suggested_name,
           count(distinct n.user_id)::integer as user_count,
           count(*)::integer as cook_count,
           max(n.at) as last_seen_at
    from names n
    group by 1
  ), up as (
    insert into public.unmatched_dish_names as u (name_key, name, suggested_name, user_count, cook_count, last_seen_at)
      select name_key, name, suggested_name, user_count, cook_count, last_seen_at from agg
      on conflict (name_key) do update
        set name = excluded.name, suggested_name = excluded.suggested_name, user_count = excluded.user_count,
            cook_count = excluded.cook_count, last_seen_at = excluded.last_seen_at, updated_at = now()
    returning 1
  )
  delete from public.unmatched_dish_names u where not exists (select 1 from agg a where a.name_key = u.name_key);
end;
$$;

--
-- Name: reject_seasonal_interaction(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.reject_seasonal_interaction() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if exists (select 1 from public.posts p where p.id = new.post_id and p.kind = 'seasonal') then
    raise exception 'post_not_interactive' using errcode = '23514';
  end if;
  return new;
end;
$$;

--
-- Name: rematch_dishes(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.rematch_dishes() RETURNS integer
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
declare
  v_count integer := 0;
  v_n integer;
begin
  -- 原版：dish_id 空的、或程式比對出來的（dictionary、suffix），用第一筆發佈的紀錄的菜名重算。
  -- 改了 dish_id 的版本由 sync_version_wishes 帶著跟著它的想做（posts 照原本的觸發器同步）
  with firsts as (
    select distinct on (v.id) v.id, v.dish_id, v.dish_matched_by, c.title
    from public.versions v
    join public.cooks c on c.version_id = v.id and c.status = 'published' and c.purged_at is null
    where v.branched_from_version_id is null
      and (v.dish_id is null or v.dish_matched_by in ('dictionary', 'suffix'))
    order by v.id, c.published_at, c.id
  ), exact as materialized (
    select f.*, private.match_dish(f.title) as exact_id from firsts f
  ), matched as (
    select e.id, e.dish_id as old_id, e.dish_matched_by as old_by,
           coalesce(e.exact_id, private.match_dish_suffix(e.title)) as new_id,
           case when e.exact_id is not null then 'dictionary' else 'suffix' end as new_by
    from exact e
  )
  update public.versions v set dish_id = m.new_id, dish_matched_by = m.new_by
    from matched m
    where v.id = m.id and m.new_id is not null
      and (m.old_id, m.old_by) is distinct from (m.new_id, m.new_by);
  get diagnostics v_n = row_count;
  v_count := v_count + v_n;

  -- 菜名還是對不到、但有 AI 給的通用菜名：完全等於字典的名稱或別名就補上，記 ai（和 complete_organize_cook 一樣），不用再叫 AI。
  -- 原版和它另開的版本一起補；原版自己的通用菜名優先
  with named as (
    select distinct on (r.id) r.id as root_id, d.id as dish_id
    from private.version_suggested_names s
    join public.versions v on v.id = s.version_id and v.dish_id is null
    join public.versions r on r.id = coalesce(v.branched_from_version_id, v.id) and r.dish_id is null
    join public.dishes d on d.id = private.match_dish(s.name) and not d.deprecated
    order by r.id, (v.id = r.id) desc, v.id
  )
  update public.versions v set dish_id = n.dish_id, dish_matched_by = 'ai'
    from named n
    where v.dish_id is null and (v.id = n.root_id or v.branched_from_version_id = n.root_id);
  get diagnostics v_n = row_count;
  v_count := v_count + v_n;

  -- 另開的版本跟著原版（自己是 ai、admin 的不動）
  update public.versions b set dish_id = a.dish_id, dish_matched_by = a.dish_matched_by
    from public.versions a
    where b.branched_from_version_id = a.id and a.dish_id is not null
      and (b.dish_id is null or b.dish_matched_by in ('dictionary', 'suffix'))
      and (b.dish_id, b.dish_matched_by) is distinct from (a.dish_id, a.dish_matched_by);
  get diagnostics v_n = row_count;
  v_count := v_count + v_n;

  -- 想做：來源版本有一道菜的跟著來源（還空著的補上；已經跟著的由觸發器同步）
  update public.wishes w set dish_id = v.dish_id
    from public.cooks c
    join public.versions v on v.id = c.version_id
    where w.source_cook_id = c.id and v.dish_id is not null and w.dish_id is distinct from v.dish_id;
  get diagnostics v_n = row_count;
  v_count := v_count + v_n;

  -- 其他照自己的菜名重算：沒有來源紀錄，或來源版本還沒有一道菜
  with candidates as (
    select w.id, w.dish_id, w.title
    from public.wishes w
    where w.source_cook_id is null
       or not exists (
         select 1 from public.cooks c join public.versions v on v.id = c.version_id
         where c.id = w.source_cook_id and v.dish_id is not null
       )
  ), matched as (
    select c.id, c.dish_id as old_id,
           coalesce(private.match_dish(c.title), private.match_dish_suffix(c.title)) as new_id
    from candidates c
  )
  update public.wishes w set dish_id = m.new_id
    from matched m
    where w.id = m.id and m.new_id is not null and m.new_id is distinct from m.old_id;
  get diagnostics v_n = row_count;

  -- 同一道菜的比對：菜名完全等於哪一道菜，照新的字典重算
  update private.match_items i set title_dish = n.title_dish
    from (
      select m.cook_id, m.wish_id, private.match_title_dish(coalesce(c.title, w.title)) as title_dish
      from private.match_items m
      left join public.cooks c on c.id = m.cook_id
      left join public.wishes w on w.id = m.wish_id
    ) n
    where (i.cook_id = n.cook_id or i.wish_id = n.wish_id) and i.title_dish is distinct from n.title_dish;
  return v_count + v_n;
end;
$$;

--
-- Name: request_friend(uuid, uuid, text); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.request_friend(p_requester uuid, p_target uuid, p_via text) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_status text;
  v_requested_by uuid;
begin
  if p_requester = p_target then
    return 'self';
  end if;
  select f.status, f.requested_by into v_status, v_requested_by from public.friendships f
    where f.user_low_id = least(p_requester, p_target) and f.user_high_id = greatest(p_requester, p_target)
    for update;
  if v_status = 'accepted' then
    return 'already_friends';
  elsif v_status = 'pending' and v_requested_by = p_requester then
    return 'already_requested';
  elsif v_status = 'pending' then
    update public.friendships f set status = 'accepted', accepted_at = now()
      where f.user_low_id = least(p_requester, p_target) and f.user_high_id = greatest(p_requester, p_target);
    return 'befriended';
  end if;
  insert into public.friendships (user_low_id, user_high_id, status, requested_by, via)
    values (least(p_requester, p_target), greatest(p_requester, p_target), 'pending', p_requester, p_via);
  -- 同一個人再送一次（對方刪掉之後）：只留最新一則通知
  delete from public.notifications n
    where n.user_id = p_target and n.type = 'friend_request' and n.actor_ids = array[p_requester];
  insert into public.notifications (user_id, type, actor_ids) values (p_target, 'friend_request', array[p_requester]);
  return 'requested';
end;
$$;

--
-- Name: requeue_unmatched_cooks(timestamp with time zone); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.requeue_unmatched_cooks(p_before timestamp with time zone) RETURNS integer
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
declare
  v_cook uuid;
  v_count integer := 0;
begin
  for v_cook in
    select f.id from (
      select distinct on (v.id) c.id, c.published_at
      from public.versions v
      join public.cooks c on c.version_id = v.id and c.status = 'published' and c.deleted_at is null and c.purged_at is null
      where v.dish_id is null and c.user_id is not null
        and not exists (select 1 from private.version_suggested_names s where s.version_id = v.id)
      order by v.id, c.published_at, c.id
    ) f
    where not exists (select 1 from public.cook_diffs d where d.cook_id = f.id and d.computed_at >= p_before)
      and not exists (
        select 1 from public.background_jobs j
        where j.kind = 'organize_cook' and j.dedupe_key = f.id::text and j.status in ('pending', 'running'))
    order by f.published_at, f.id
  loop
    -- 晚一點才跑：等同一次部署的 Edge Functions 與字典都更新好
    perform private.enqueue_organize_cook(v_cook, interval '15 minutes');
    if exists (
      select 1 from public.background_jobs j
      where j.kind = 'organize_cook' and j.dedupe_key = v_cook::text and j.status = 'pending'
    ) then
      v_count := v_count + 1;
    end if;
  end loop;
  return v_count;
end;
$$;

--
-- Name: require_active_user(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.require_active_user() RETURNS uuid
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := (select auth.uid());
begin
  if v_user is null or not private.is_active_user() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return v_user;
end;
$$;

--
-- Name: resolve_cook_version(uuid, jsonb); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.resolve_cook_version(p_user uuid, p_version jsonb) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_id uuid := (p_version ->> 'id')::uuid;
  v_label text := nullif(btrim(p_version ->> 'label'), '');
  v_from uuid := (p_version ->> 'branched_from')::uuid;
  v_base uuid;
begin
  if exists (select 1 from public.versions v where v.id = v_id and v.user_id = p_user) then
    return v_id;
  end if;
  if not coalesce((p_version ->> 'new')::boolean, false) or exists (select 1 from public.versions v where v.id = v_id) then
    raise exception 'version_not_found' using errcode = 'P0002';
  end if;

  if v_from is not null then
    select coalesce(v.branched_from_version_id, v.id) into v_base
      from public.versions v where v.id = v_from and v.user_id = p_user;
    if v_base is null or not exists (
      select 1 from public.cooks c where c.version_id = v_base and c.status = 'published'
    ) then
      raise exception 'branch_source_invalid' using errcode = 'P0002',
        hint = '另開的版本要從自己、已經有發佈紀錄的版本開出來';
    end if;
    if v_label is null then
      raise exception 'version_label_required' using errcode = '23514';
    end if;
  end if;

  insert into public.versions (id, user_id, label, branched_from_version_id)
    values (v_id, p_user, v_label, v_base);
  return v_id;
end;
$$;

--
-- Name: resolve_friend_code(uuid, text); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.resolve_friend_code(p_viewer uuid, p_code text) RETURNS uuid
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $_$
declare
  v_code text := upper(regexp_replace(coalesce(p_code, ''), '\s', '', 'g'));
  v_owner uuid;
begin
  if v_code !~ '^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$' then
    return null;
  end if;
  select c.user_id into v_owner from public.friend_codes c
    join public.user_profiles p on p.user_id = c.user_id
    where c.code = v_code and p.status = 'active';
  if v_owner is null or private.is_blocked(p_viewer, v_owner) then
    return null;
  end if;
  return v_owner;
end;
$_$;

--
-- Name: reviewable_dish_names(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.reviewable_dish_names() RETURNS TABLE(name_key text, name text, review_status text, user_count integer)
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  select u.name_key, case when u.user_count >= 2 then u.name else u.suggested_name end, u.review_status, u.user_count
  from public.unmatched_dish_names u
  where u.user_count >= 2 or u.suggested_name is not null
$$;

--
-- Name: revoke_share_link(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.revoke_share_link() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  update public.share_links s set revoked_at = now()
  where s.cook_id = new.id and s.revoked_at is null;
  return null;
end;
$$;

--
-- Name: rollup_event_segments(text); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.rollup_event_segments(p_month text) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO ''
    AS $$
  insert into public.product_metrics_monthly as m (month, metric, segment, value, sample_size)
  select p_month, 'event:' || s.name, s.segment, count(*), count(distinct s.analytics_id)
  from (
    select e.name, e.analytics_id,
      case
        -- 新手引導每一步的開始、完成、跳過
        when e.name = 'onboarding.step'
          and e.props ->> 'step' in ('inviter_cooks', 'find_friends', 'install', 'done', 'vision')
          and e.props ->> 'action' in ('start', 'complete', 'skip')
          then 'step:' || (e.props ->> 'step') || ':' || (e.props ->> 'action')
        -- 推播的開啟（關閉不算）
        when e.name = 'push.toggled' and e.props ->> 'enabled' = 'true' then 'enabled:true'
        -- 圖卡分享：取消的不算
        when e.name in ('footprint.shared', 'cook_card.shared', 'profile_card.shared') and e.props ->> 'result' in ('shared', 'downloaded')
          then 'result:done'
      end as segment
    from public.product_events e
    where e.name in ('onboarding.step', 'push.toggled', 'footprint.shared', 'cook_card.shared', 'profile_card.shared')
      and e.at >= (p_month || '-01')::date::timestamp at time zone 'Asia/Taipei'
      and e.at < ((p_month || '-01')::date + interval '1 month')::timestamp at time zone 'Asia/Taipei'
  ) s
  where s.segment is not null
  group by s.name, s.segment
  on conflict (month, metric, segment) do update
    set value = excluded.value, sample_size = excluded.sample_size, updated_at = now()
    where (m.value, m.sample_size) is distinct from (excluded.value, excluded.sample_size);
$$;

--
-- Name: rollup_last_month_product_metrics(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.rollup_last_month_product_metrics() RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select private.rollup_product_metrics(to_char(((now() at time zone 'Asia/Taipei')::date - interval '1 month'), 'YYYY-MM'));
$$;

--
-- Name: rollup_perf_daily(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.rollup_perf_daily() RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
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

--
-- Name: rollup_product_metrics(text); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.rollup_product_metrics(p_month text) RETURNS void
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

--
-- Name: rollup_recent_product_metrics(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.rollup_recent_product_metrics() RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_now date := (now() at time zone 'Asia/Taipei')::date;
begin
  perform private.rollup_product_metrics(to_char(v_now, 'YYYY-MM'));
  perform private.rollup_product_metrics(to_char(v_now - interval '1 month', 'YYYY-MM'));
end;
$$;

--
-- Name: run_daily_maintenance(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.run_daily_maintenance() RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_step text;
  v_failed boolean := false;
begin
  -- 草稿與想做先處理：它們刪掉之後，參考的紀錄才可能真正刪除；匯總一定在刪除原始資料之前（產品事件、效能）
  foreach v_step in array array[
    'purge_old_error_logs', 'purge_old_ai_usage', 'purge_old_notifications',
    'purge_old_join_requests',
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

--
-- Name: run_health_check(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.run_health_check() RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_problems text[] := private.health_problems();
begin
  if cardinality(v_problems) = 0 then
    perform private.log_error('cron', 'health_ok', 'health_check', 'info');
    return;
  end if;
  perform private.log_error('cron', 'health_alert', array_to_string(v_problems, ','), 'warning');
  insert into public.notifications (user_id, type, actor_ids, actor_count, item_count, alert_codes)
  select p.user_id, 'system_alert', '{}', 0, cardinality(v_problems), v_problems
  from public.user_profiles p
  where p.role = 'system_admin' and p.status = 'active';
end;
$$;

--
-- Name: scheduled_runs(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.scheduled_runs() RETURNS TABLE(ord integer, id text, last_ok_at timestamp with time zone, stale boolean)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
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

--
-- Name: seasonal_greeting(integer); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.seasonal_greeting(p_month integer) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select coalesce((select c.data -> 'greetings' ->> (p_month - 1) from public.dict_calendar c), '');
$$;

--
-- Name: seasonal_link_source(text); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.seasonal_link_source(p_url text) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $_$
  select s.source
  from (values
    ('fae', 'fae\.moa\.gov\.tw', ''),
    ('kmweb', 'kmweb\.moa\.gov\.tw', ''),
    ('agriharvest', 'agriharvest\.tw', ''),
    ('newsmarket', 'newsmarket\.com\.tw', '/blog'),
    ('foodnext', 'foodnext\.net', ''),
    ('smiletaiwan', 'smiletaiwan\.cw\.com\.tw', '')
  ) as s(source, host, path)
  where p_url ~ ('^https://([A-Za-z0-9-]+\.)*' || s.host || s.path || '([/?#]|$)');
$_$;

--
-- Name: seasonal_template(integer, integer); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.seasonal_template(p_year integer, p_month integer, OUT title text, OUT body text) RETURNS record
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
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
  body := private.seasonal_greeting(p_month) || left(body, 150);
end;
$$;

--
-- Name: second_time_moment(uuid); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.second_time_moment(p_cook_id uuid) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select jsonb_build_object(
    'kind', 'second_time',
    'cooked_on', f.cooked_on,
    'thumb_path', private.moment_cover(f.id)
  )
  from public.cooks me
  join public.cooks f on f.version_id = me.version_id and f.id <> me.id and f.status = 'published' and f.deleted_at is null
  where me.id = p_cook_id
    and (select count(*) from public.cooks x
         where x.version_id = me.version_id and x.status = 'published' and x.deleted_at is null) = 2;
$$;

--
-- Name: send_look_invites(uuid); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.send_look_invites(p_cook_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  r record;
  v_id uuid;
begin
  for r in
    select i.invitee_id, c.user_id as author_id
    from public.cook_look_invites i
    join public.cooks c on c.id = i.cook_id
    where i.cook_id = p_cook_id and c.visibility = 'friends'
      and private.is_friend(c.user_id, i.invitee_id)
      and not private.is_blocked(c.user_id, i.invitee_id)
      and private.can_view_cook(i.invitee_id, c.id)
      and not exists (
        select 1 from public.friend_preferences fp
        where fp.user_id = i.invitee_id and fp.friend_id = c.user_id and fp.mute_look_invites
      )
  loop
    insert into public.notifications (user_id, type, actor_ids, post_id)
      values (r.invitee_id, 'look_invite', array[r.author_id], p_cook_id)
      returning id into v_id;
    if v_id is not null then
      update public.cook_look_invites i set notified_at = now()
        where i.cook_id = p_cook_id and i.invitee_id = r.invitee_id;
      delete from public.notifications n
        where n.user_id = r.invitee_id and n.type = 'first_share' and n.post_id = p_cook_id;
    end if;
  end loop;
end;
$$;

--
-- Name: send_push_request(uuid); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.send_push_request(p_notification_id uuid) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select private.call_push(jsonb_build_object('notification_id', p_notification_id));
$$;

--
-- Name: set_timestamps(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.set_timestamps() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
begin
  new.created_at := old.created_at;
  new.updated_at := case when current_setting('app.keep_updated_at', true) = 'on' then old.updated_at else now() end;
  return new;
end;
$$;

--
-- Name: set_updated_at(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.set_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
begin
  new.updated_at := now();
  return new;
end;
$$;

--
-- Name: shared_cook_titles(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.shared_cook_titles() RETURNS TABLE(title_key text, user_count bigint)
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  select lower(btrim(c.title)), count(distinct c.user_id)
  from public.cooks c
  where c.status = 'published' and c.deleted_at is null and c.purged_at is null
    and c.user_id is not null and btrim(c.title) <> ''
  group by 1
  having count(distinct c.user_id) >= 2
$$;

--
-- Name: suggestion_card_active(jsonb); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.suggestion_card_active(p_state jsonb) RETURNS boolean
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  select coalesce((p_state->>'shownAt')::timestamptz > now() - interval '7 days', false);
$$;

--
-- Name: suggestion_card_people(uuid); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.suggestion_card_people(p_user uuid) RETURNS TABLE(user_id uuid, display_name text, mutual_names text[], more_mutuals boolean, mutual_ids uuid[])
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_state jsonb;
  v_closed timestamptz;
  v_welcomed uuid[];
begin
  select s.suggestion_card into v_state from public.user_settings s where s.user_id = p_user;
  if not found then
    return;
  end if;
  if not private.suggestion_card_active(v_state) and (v_state->>'appearances')::integer > 0 then
    -- 滿 7 天自己收起的，從第 7 天起算
    v_closed := coalesce((v_state->>'shownAt')::timestamptz + interval '7 days', (v_state->>'closedAt')::timestamptz);
    if (v_state->>'appearances')::integer >= 3 or v_closed > now() - interval '30 days' then
      return;
    end if;
  end if;
  if not private.has_few_friends(p_user) then
    return;
  end if;
  -- 動態第一頁（feed_page 預設 20 則）的歡迎卡片是誰的
  select coalesce(array_agg(f.author_id) filter (where f.kind = 'member_joined'), '{}') into v_welcomed
  from (
    select c.kind, c.author_id from private.feed_candidates(p_user) c
    order by c.published_at desc, c.id desc
    limit 20
  ) f;
  -- 多拿幾位，拿掉重複的之後還湊得到 3 位；順序照原本的
  return query
    select r.user_id, r.display_name, r.mutual_names, r.more_mutuals, r.mutual_ids
    from private.friend_suggestion_rows(p_user, 3 + cardinality(v_welcomed)) with ordinality
      as r(user_id, display_name, mutual_names, more_mutuals, mutual_ids, n)
    where r.user_id <> all (v_welcomed)
    order by r.n
    limit 3;
end;
$$;

--
-- Name: sync_cook_match(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.sync_cook_match() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform private.refresh_match_items(array[new.version_id, case when tg_op = 'UPDATE' then old.version_id end]);
  return null;
end;
$$;

--
-- Name: sync_cook_post(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.sync_cook_post() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if tg_op = 'DELETE' then
    delete from public.posts p where p.id = old.id;
    return old;
  end if;

  if new.status <> 'published' or new.purged_at is not null then
    delete from public.posts p where p.id = new.id;
    return new;
  end if;

  insert into public.posts as p_old (id, kind, author_id, venue_user_id, visibility, dish_id, published_at, deleted_at)
  select new.id, 'cook', new.user_id, v.venue_user_id, new.visibility, v.dish_id, new.published_at, new.deleted_at
  from public.versions v where v.id = new.version_id
  on conflict (id) do update set
    author_id = excluded.author_id,
    venue_user_id = excluded.venue_user_id,
    visibility = excluded.visibility,
    dish_id = excluded.dish_id,
    published_at = excluded.published_at,
    deleted_at = excluded.deleted_at
  where (p_old.author_id, p_old.venue_user_id, p_old.visibility, p_old.dish_id, p_old.published_at, p_old.deleted_at)
    is distinct from
    (excluded.author_id, excluded.venue_user_id, excluded.visibility, excluded.dish_id, excluded.published_at, excluded.deleted_at);
  return new;
end;
$$;

--
-- Name: sync_cook_source_match(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.sync_cook_source_match() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_row public.cook_sources := case when tg_op = 'DELETE' then old else new end;
begin
  if v_row.kind <> 'uses' then
    perform private.refresh_match_items(array(
      select c.version_id from public.cooks c where c.id = v_row.cook_id and c.status = 'published'
    ));
  end if;
  return null;
end;
$$;

--
-- Name: sync_version_posts(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.sync_version_posts() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  update public.posts p
  set venue_user_id = new.venue_user_id, dish_id = new.dish_id
  from public.cooks c
  where c.version_id = new.id and p.id = c.id
    and (p.venue_user_id, p.dish_id) is distinct from (new.venue_user_id, new.dish_id);
  return new;
end;
$$;

--
-- Name: sync_version_wishes(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.sync_version_wishes() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  update public.wishes w set dish_id = new.dish_id
    from public.cooks c
    where c.version_id = new.id and w.source_cook_id = c.id and w.dish_id is distinct from new.dish_id;
  return new;
end;
$$;

--
-- Name: sync_wish_match(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.sync_wish_match() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform private.refresh_match_items(array[new.id] || array(
    select c.version_id from public.cooks c where tg_op = 'UPDATE' and c.id = old.cooked_cook_id
  ));
  return null;
end;
$$;

--
-- Name: sync_wish_post(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.sync_wish_post() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if tg_op = 'DELETE' then
    delete from public.posts p where p.id = old.id;
    return old;
  end if;

  if new.shared_to_feed then
    insert into public.posts (id, kind, author_id, venue_user_id, visibility, dish_id, published_at, deleted_at)
    values (new.id, 'wish', new.user_id, new.user_id, 'friends', new.dish_id, now(), new.deleted_at)
    on conflict (id) do update set
      author_id = excluded.author_id,
      venue_user_id = excluded.venue_user_id,
      visibility = 'friends',
      dish_id = excluded.dish_id,
      deleted_at = excluded.deleted_at;
  else
    update public.posts p
    set visibility = 'private', dish_id = new.dish_id, deleted_at = new.deleted_at
    where p.id = new.id;
  end if;
  return new;
end;
$$;

--
-- Name: user_identities_check_bio(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.user_identities_check_bio() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform private.assert_text_limit('bio', new.bio);
  return new;
end;
$$;

--
-- Name: user_settings_before_write(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.user_settings_before_write() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
begin
  if new.timezone = 'Asia/Taipei' then
    return new;
  end if;
  if not exists (select 1 from pg_catalog.pg_timezone_names where name = new.timezone) then
    raise exception 'invalid_timezone: %', new.timezone using errcode = '22023';
  end if;
  return new;
end;
$$;

--
-- Name: versions_before_write(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.versions_before_write() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform private.assert_text_limit('version_label', new.label);

  if new.branched_from_version_id is not null and not exists (
    select 1 from public.versions v
    where v.id = new.branched_from_version_id
      and v.branched_from_version_id is null
      and v.user_id is not distinct from new.user_id
  ) then
    raise exception 'invalid_branch_source' using errcode = '23514',
      hint = '另開的版本要從自己的、不是另開的版本開出來';
  end if;

  if new.starred_cook_id is not null and not exists (
    select 1 from public.cooks c where c.id = new.starred_cook_id and c.version_id = new.id
  ) then
    raise exception 'starred_cook_not_in_version' using errcode = '23514';
  end if;

  return new;
end;
$$;

--
-- Name: visible_notifications(uuid); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.visible_notifications(p_user uuid) RETURNS SETOF public.notifications
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select n.* from public.notifications n
  where n.user_id = p_user and private.can_view_notification(p_user, n);
$$;

--
-- Name: welcome_relation(uuid, uuid); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.welcome_relation(p_viewer uuid, p_new_user uuid) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select case
    when p_new_user = p_viewer then 'self'
    when private.is_friend(p_viewer, p_new_user) then 'friend'
    else coalesce((
      select case when f.requested_by = p_viewer then 'pending_sent' else 'pending_received' end
      from public.friendships f
      where f.user_low_id = least(p_viewer, p_new_user) and f.user_high_id = greatest(p_viewer, p_new_user)
    ), case
      when not coalesce((select s.show_suggestions from public.user_settings s where s.user_id = p_viewer), true)
        or not coalesce((select s.suggest_me from public.user_settings s where s.user_id = p_new_user), true)
        or exists (
          select 1 from public.friend_suggestion_dismissals d
          where d.user_id = p_viewer and d.dismissed_user_id = p_new_user
        )
        then 'unavailable'
      else 'none'
    end)
  end;
$$;

--
-- Name: wish_collection_items_before_insert(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.wish_collection_items_before_insert() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if not exists (select 1 from public.wish_collections c where c.id = new.collection_id and c.user_id = new.user_id)
     or not exists (select 1 from public.wishes w where w.id = new.wish_id and w.user_id = new.user_id) then
    raise exception 'wish_collection_owner_mismatch' using errcode = '23514';
  end if;
  return new;
end;
$$;

--
-- Name: wish_collections_before_write(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.wish_collections_before_write() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform private.assert_text_limit('wish_collection_name', new.name);
  return new;
end;
$$;

--
-- Name: wish_companion_rows(uuid, uuid[]); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.wish_companion_rows(p_viewer uuid, p_ids uuid[]) RETURNS TABLE(wish_id uuid, kind text, level text, user_id uuid, display_name text, cook_id uuid, at timestamp with time zone)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  with x as (
    select w.id, w.user_id, w.source_cook_id from public.wishes w where w.id = any (p_ids) and w.deleted_at is null
  ),
  -- 同一道菜的想做與紀錄（規則見 match_pairs）
  pair as materialized (
    select p.* from private.match_pairs(array(select m from private.match_items m join x on x.id = m.wish_id)) p
  ),
  -- 從誰的紀錄收進來的：卡片上已經寫了那個人，不再列。看得到來源才算，和 wish_origin（卡片標題）的判斷相同
  src as materialized (
    select x.id as wish_id, sc.user_id
    from x
    join public.cooks sc on sc.id = x.source_cook_id
    where private.can_view_cook(p_viewer, sc.id)
  ),
  -- 看得到的也想做：已分享、沒刪除，作者是直接好友（不含封鎖）；和 can_view_post 對想做的判斷相同，直接寫條件省掉逐筆呼叫
  fr as materialized (
    select f.id from private.friend_ids(p_viewer) f(id) where not private.is_blocked(p_viewer, f.id)
  ),
  wishers as (
    select g.wish_id, m.user_id, m.created_at as at,
      (m.cooked_cook_id is not null or m.done_at is not null) as done,
      case when m.cooked_cook_id is not null and private.can_view_cook(p_viewer, m.cooked_cook_id) then m.cooked_cook_id end as cook_id
    from pair g
    join x on x.id = g.wish_id
    join public.wishes m on m.id = g.other_wish_id
    where m.deleted_at is null and m.shared_to_feed and m.user_id <> p_viewer and m.user_id <> x.user_id
      and m.user_id in (select fr.id from fr)
  ),
  -- 不是好友的人做的：先用場地篩完（materialized 固定這個順序），留下的幾筆才交給 can_view_cook；
  -- 不固定的話，資料庫可能對全站同一道菜的每一筆都呼叫一次
  other as materialized (
    select g.wish_id, c0.id as cid from pair g join public.cooks c0 on c0.id = g.other_cook_id
    where c0.user_id not in (select fr.id from fr)
      and c0.version_id in (select v.id from public.versions v where v.venue_user_id = p_viewer or v.venue_user_id in (select fr.id from fr))
  ),
  -- 每個人留最近一筆看得到的。同一道菜的紀錄可能來自全站的人，先分成兩種再判斷：
  -- 好友直接比可見範圍；其他人要場地是我或我的好友，再交給 can_view_cook
  cooks as (
    select distinct on (x.id, c.user_id) x.id as wish_id, c.user_id, c.id as cook_id, coalesce(c.published_at, c.created_at) as at
    from (
      select g.wish_id, c0.id as cid from pair g join public.cooks c0 on c0.id = g.other_cook_id
      where c0.user_id in (select fr.id from fr) and c0.visibility = 'friends'
      union all
      select o.wish_id, o.cid from other o where private.can_view_cook(p_viewer, o.cid)
    ) k
    join x on x.id = k.wish_id
    join public.cooks c on c.id = k.cid
    where c.status = 'published' and c.deleted_at is null and c.purged_at is null
      and c.user_id is not null and c.user_id <> p_viewer and c.user_id <> x.user_id
    order by x.id, c.user_id, coalesce(c.published_at, c.created_at) desc
  ),
  cooked as (
    select distinct on (a.wish_id, a.user_id) a.wish_id, a.user_id, a.cook_id, a.at
    from (
      select cs.wish_id, cs.user_id, cs.cook_id, cs.at from cooks cs
      union all
      select wd.wish_id, wd.user_id, wd.cook_id, wd.at from wishers wd where wd.done
    ) a
    order by a.wish_id, a.user_id, (a.cook_id is null), a.at desc
  ),
  also as (
    select distinct on (wr.wish_id, wr.user_id) wr.wish_id, wr.user_id, null::uuid as cook_id, wr.at
    from wishers wr
    where not exists (select 1 from cooked cd where cd.wish_id = wr.wish_id and cd.user_id = wr.user_id)
    order by wr.wish_id, wr.user_id, wr.at desc
  ),
  allp as (
    select u.*
    from (
      select 'also'::text as kind, a.* from also a
      union all
      select 'cooked'::text, c.* from cooked c
    ) u
    where not exists (select 1 from src where src.wish_id = u.wish_id and src.user_id = u.user_id)
  ),
  -- 身分等級每個人只算一次（一頁的名單裡同一位朋友會在很多則想做出現）
  lvl as materialized (
    select u.user_id, private.identity_level(p_viewer, u.user_id) as level
    from (select distinct a.user_id from allp a) u
  ),
  lv as (
    select p.*, l.level from allp p join lvl l on l.user_id = p.user_id
  )
  select lv.wish_id, lv.kind, lv.level,
    case when lv.level <> 'anonymous' then lv.user_id end,
    case when lv.level <> 'anonymous' then i.display_name end,
    lv.cook_id, lv.at
  from lv
  left join public.user_identities i on i.user_id = lv.user_id and lv.level <> 'anonymous';
$$;

--
-- Name: wish_cook_ref(uuid, uuid); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.wish_cook_ref(p_viewer uuid, p_cook_id uuid) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  -- 看不到、已刪除的是 null；看不到身分的人不給名字（can_see_identity 看的是登入的人，和 p_viewer 是同一位）
  select jsonb_build_object(
    'id', c.id,
    'title', c.title,
    'cooked_on', c.cooked_on,
    'mine', c.user_id is not distinct from p_viewer,
    'author_name', case when c.user_id is distinct from p_viewer and private.can_see_identity(c.user_id)
      then (select i.display_name from public.user_identities i where i.user_id = c.user_id) end,
    'thumb_path', (
      select ph.thumb_path from public.photos ph
      where ph.owner_type = 'cook' and ph.owner_id = c.id
      order by ph.sort_order limit 1
    )
  )
  from public.cooks c
  where c.id = p_cook_id and c.deleted_at is null and private.can_view_cook(p_viewer, c.id);
$$;

--
-- Name: wish_done_moment(uuid, uuid); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.wish_done_moment(p_user uuid, p_wish_id uuid) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select jsonb_build_object(
    'kind', 'wish_done',
    'wish_created_at', w.created_at,
    'thumb_url', a.thumbnail_url,
    'thumb_path', private.moment_cover(sc.id),
    'source', case
      when sw.id is not null and private.moment_name(p_user, sw.user_id) is not null then
        jsonb_build_object('kind', 'wish', 'user_id', sw.user_id, 'name', private.moment_name(p_user, sw.user_id))
      when sc.user_id <> p_user and private.moment_name(p_user, sc.user_id) is not null then
        jsonb_build_object('kind', 'cook', 'user_id', sc.user_id, 'name', private.moment_name(p_user, sc.user_id), 'title', sc.title)
    end
  )
  from public.wishes w
  left join public.ancestors a on a.id = w.ancestor_id
  left join public.cooks sc on sc.id = w.source_cook_id and sc.deleted_at is null and private.can_view_cook(p_user, sc.id)
  left join public.wishes sw on sw.id = w.source_wish_id and sw.user_id <> p_user and sw.deleted_at is null
    and sw.shared_to_feed and private.can_view_post(p_user, sw.id)
  where w.id = p_wish_id;
$$;

--
-- Name: wish_origin(uuid, uuid); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.wish_origin(p_user uuid, p_wish_id uuid) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select jsonb_build_object(
    'source_wish_author_id', case when sw.id is not null and private.can_view_post(p_user, sw.id) then sw.user_id end,
    'source_wish_author_name', case when sw.id is not null and private.can_view_post(p_user, sw.id) then swi.display_name end,
    'source_cook_author_id', case when private.can_view_cook(p_user, w.source_cook_id) then sc.user_id end,
    'source_cook_author_name', case when private.can_view_cook(p_user, w.source_cook_id) then sci.display_name end
  )
  from public.wishes w
  left join public.wishes sw on sw.id = w.source_wish_id and sw.deleted_at is null and sw.shared_to_feed
  left join public.user_identities swi on swi.user_id = sw.user_id
  left join public.cooks sc on sc.id = w.source_cook_id
  left join public.user_identities sci on sci.user_id = sc.user_id
  where w.id = p_wish_id;
$$;

--
-- Name: wish_social(uuid, uuid[]); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.wish_social(p_viewer uuid, p_ids uuid[]) RETURNS TABLE(wish_id uuid, also_count integer, also_name text, also_user_ids uuid[], cooked_count integer, cooked_name text, cooked_user_ids uuid[], already_mine boolean, also_names text[], cooked_names text[], you_also boolean, you_cooked boolean)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  with pair as materialized (
    -- 我的想做與紀錄裡，和這幾則是同一道菜的
    select p.* from private.match_pairs(
      array(select m from private.match_items m where m.wish_id = any (p_ids)), array[p_viewer]
    ) p
  ),
  ids as (
    select w.id
    from public.wishes w
    where w.id = any (p_ids) and w.deleted_at is null and w.user_id <> p_viewer
      -- 從我的紀錄收進來的：卡片上已經寫了「你的」，不再加「你」（自己的紀錄一定看得到）
      and not exists (select 1 from public.cooks sc where sc.id = w.source_cook_id and sc.user_id = p_viewer)
  ),
  my_w as (
    select g.wish_id, (m.cooked_cook_id is not null or m.done_at is not null) as done
    from pair g
    join ids on ids.id = g.wish_id
    join public.wishes m on m.id = g.other_wish_id
    where m.user_id = p_viewer and m.deleted_at is null
  ),
  my_c as (
    select distinct ids.id
    from pair g
    join ids on ids.id = g.wish_id
    join public.cooks c on c.id = g.other_cook_id
    where c.user_id = p_viewer and c.status = 'published' and c.deleted_at is null and c.purged_at is null
  ),
  you as (
    select ids.id,
      (exists (select 1 from my_c where my_c.id = ids.id)
        or exists (select 1 from my_w where my_w.wish_id = ids.id and my_w.done)) as cooked,
      exists (select 1 from my_w where my_w.wish_id = ids.id) as any_mine
    from ids
  )
  select
    i.id,
    coalesce(s.also_count, 0),
    s.also_name,
    coalesce(s.also_user_ids, '{}'),
    coalesce(s.cooked_count, 0),
    s.cooked_name,
    coalesce(s.cooked_user_ids, '{}'),
    -- 「已在想做」只看來源：同名但來源不同的，仍可以再收
    exists (
      select 1 from pair g
      join public.wishes m on m.id = g.other_wish_id
      where g.wish_id = i.id and g.by_source and m.user_id = p_viewer and m.deleted_at is null
    ),
    coalesce(s.also_names, '{}'),
    coalesce(s.cooked_names, '{}'),
    coalesce(y.any_mine and not y.cooked, false),
    coalesce(y.cooked, false)
  from unnest(p_ids) as i(id)
  left join (
    select r.wish_id,
      (count(*) filter (where r.kind = 'also'))::integer as also_count,
      (array_agg(r.display_name order by r.at desc) filter (where r.kind = 'also' and r.display_name is not null))[1] as also_name,
      (array_agg(r.display_name order by r.at desc) filter (where r.kind = 'also' and r.display_name is not null))[1:2] as also_names,
      (array_agg(r.user_id order by r.at desc) filter (where r.kind = 'also' and r.display_name is not null))[1:3] as also_user_ids,
      (count(*) filter (where r.kind = 'cooked'))::integer as cooked_count,
      (array_agg(r.display_name order by r.at desc) filter (where r.kind = 'cooked' and r.display_name is not null))[1] as cooked_name,
      (array_agg(r.display_name order by r.at desc) filter (where r.kind = 'cooked' and r.display_name is not null))[1:2] as cooked_names,
      (array_agg(r.user_id order by r.at desc) filter (where r.kind = 'cooked' and r.display_name is not null))[1:3] as cooked_user_ids
    from private.wish_companion_rows(p_viewer, p_ids) r
    group by r.wish_id
  ) s on s.wish_id = i.id
  left join you y on y.id = i.id;
$$;

--
-- Name: wishes_before_write(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.wishes_before_write() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform private.assert_text_limit('title', new.title);
  perform private.assert_text_limit('wish_note', new.note);
  perform private.assert_text_limit('wish_share_text', new.share_text);
  return new;
end;
$$;

--
-- Name: accept_join_request(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.accept_join_request(p_id uuid, p_invite_id uuid) RETURNS TABLE(invite_id uuid, token text, expires_at timestamp with time zone)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
  v_request public.join_requests;
  v_invite record;
begin
  select * into v_request from public.join_requests r
    where r.id = p_id and r.owner_user_id = v_user for update;
  if not found or v_request.status = 'dismissed' then
    raise exception 'join_request_not_found' using errcode = 'P0002';
  end if;
  if v_request.status = 'invited' then
    return query select i.id, i.token, i.expires_at from public.invites i
      where i.id = v_request.invite_id and i.status = 'pending';
    if not found then
      raise exception 'join_request_not_found' using errcode = 'P0002';
    end if;
    return;
  end if;

  select * into v_invite from public.create_invite(p_invite_id);
  update public.join_requests r set status = 'invited', invite_id = v_invite.invite_id where r.id = p_id;
  return query select v_invite.invite_id, v_invite.token, v_invite.expires_at;
end;
$$;

--
-- Name: comments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.comments (
    id uuid NOT NULL,
    post_id uuid NOT NULL,
    user_id uuid,
    parent_comment_id uuid,
    text text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    deleted_by text,
    CONSTRAINT comments_check CHECK (((deleted_at IS NULL) = (deleted_by IS NULL))),
    CONSTRAINT comments_check1 CHECK ((parent_comment_id IS DISTINCT FROM id)),
    CONSTRAINT comments_deleted_by_check CHECK ((deleted_by = ANY (ARRAY['commenter'::text, 'post_author'::text, 'admin'::text]))),
    CONSTRAINT comments_id_check CHECK (private.is_uuid_v7(id)),
    CONSTRAINT comments_text_check CHECK ((btrim(text) <> ''::text))
);

--
-- Name: add_comment(uuid, uuid, text, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.add_comment(p_id uuid, p_post_id uuid, p_text text, p_parent_id uuid DEFAULT NULL::uuid) RETURNS public.comments
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
  v_row public.comments;
  v_post public.posts;
  v_parent public.comments;
  r record;
begin
  -- 重送：ID 已經是自己的留言就直接回傳
  select * into v_row from public.comments c where c.id = p_id;
  if found then
    if v_row.user_id is distinct from v_user or v_row.post_id <> p_post_id then
      raise exception 'comment_exists' using errcode = '23505';
    end if;
    return v_row;
  end if;

  if not private.can_view_post(v_user, p_post_id) then
    raise exception 'post_not_found' using errcode = 'P0002';
  end if;
  select * into v_post from public.posts p where p.id = p_post_id and p.deleted_at is null;
  if not found then
    raise exception 'post_not_found' using errcode = 'P0002';
  end if;

  if p_parent_id is not null then
    -- 回覆只能一層、在同一則、上層還在（觸發器再檢查一次）
    select * into v_parent from public.comments c
      where c.id = p_parent_id and c.post_id = p_post_id and c.parent_comment_id is null and c.deleted_at is null;
    if not found then
      raise exception 'comment_reply_invalid' using errcode = '23514';
    end if;
  end if;

  insert into public.comments (id, post_id, user_id, parent_comment_id, text)
  values (p_id, p_post_id, v_user, p_parent_id, btrim(p_text))
  returning * into v_row;

  -- 通知：留言通知動態的作者（comment）。回覆通知三種人，每人最多一則，照這個順序取第一個：
  -- 被回覆的人（comment_reply）、回覆過同一串的人（thread_reply；回覆都刪掉的不算）、動態的作者（comment）。
  -- 自己不通知自己、對方看不到這則動態或互相封鎖的不通知；和開這一串的人互相封鎖的，也不通知他「這一串有新回覆」。
  -- 依收件人排序：同時有兩則回覆時，更新通知的順序一樣，不會互相卡住
  for r in
    select distinct on (x.user_id) x.user_id, x.type
    from (
      select v_parent.user_id, 'comment_reply'::text as type, 1 as priority where p_parent_id is not null
      union all
      select c.user_id, 'thread_reply', 2
      from public.comments c
      where p_parent_id is not null and c.parent_comment_id = p_parent_id and c.deleted_at is null
        and (v_parent.user_id is null or not private.is_blocked(c.user_id, v_parent.user_id))
      union all
      select v_post.author_id, 'comment', 3
    ) x
    where x.user_id is not null and x.user_id <> v_user
    order by x.user_id, x.priority
  loop
    if not private.is_blocked(v_user, r.user_id) and private.can_view_post(r.user_id, p_post_id) then
      perform private.notify_merge(r.user_id, r.type, p_post_id, v_user);
    end if;
  end loop;
  return v_row;
end;
$$;

--
-- Name: wishes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.wishes (
    id uuid NOT NULL,
    user_id uuid NOT NULL,
    title text NOT NULL,
    note text,
    dish_id text,
    source_cook_id uuid,
    ancestor_id uuid,
    shared_to_feed boolean DEFAULT false NOT NULL,
    cooked_cook_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    share_text text,
    done_at timestamp with time zone,
    source_wish_id uuid,
    CONSTRAINT wishes_id_check CHECK (private.is_uuid_v7(id)),
    CONSTRAINT wishes_note_check CHECK ((btrim(note) <> ''::text)),
    CONSTRAINT wishes_share_text_check CHECK ((btrim(share_text) <> ''::text)),
    CONSTRAINT wishes_source_wish_not_self CHECK (((source_wish_id IS NULL) OR (source_wish_id <> id))),
    CONSTRAINT wishes_title_check CHECK ((btrim(title) <> ''::text))
);

--
-- Name: add_wish(uuid, text, text, uuid, text, uuid, boolean, text, uuid, uuid[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.add_wish(p_id uuid, p_title text, p_note text DEFAULT NULL::text, p_ancestor_id uuid DEFAULT NULL::uuid, p_dish_id text DEFAULT NULL::text, p_source_cook_id uuid DEFAULT NULL::uuid, p_shared boolean DEFAULT false, p_share_text text DEFAULT NULL::text, p_source_wish_id uuid DEFAULT NULL::uuid, p_collection_ids uuid[] DEFAULT NULL::uuid[]) RETURNS public.wishes
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
  v_wish public.wishes;
  v_title text := btrim(coalesce(p_title, ''));
  v_dish text := p_dish_id;
  v_collections uuid[] := coalesce(p_collection_ids, '{}');
begin
  select * into v_wish from public.wishes w where w.id = p_id;
  if found then
    if v_wish.user_id <> v_user then
      raise exception 'wish_id_taken' using errcode = '23505';
    end if;
    return v_wish;
  end if;

  if v_title = '' then
    raise exception 'wish_title_required' using errcode = '23514';
  end if;
  if p_ancestor_id is not null and not exists (select 1 from public.ancestors a where a.id = p_ancestor_id) then
    raise exception 'ancestor_not_found' using errcode = 'P0002';
  end if;
  if p_dish_id is not null and not exists (select 1 from public.dishes d where d.id = p_dish_id) then
    raise exception 'dish_not_found' using errcode = 'P0002';
  end if;
  if p_source_cook_id is not null then
    if not private.can_view_cook(v_user, p_source_cook_id) or exists (
      select 1 from public.cooks c where c.id = p_source_cook_id and (c.user_id = v_user or c.status <> 'published')
    ) then
      raise exception 'source_not_available' using errcode = 'P0002';
    end if;
    select coalesce(v_dish, v.dish_id) into v_dish
      from public.cooks c join public.versions v on v.id = c.version_id where c.id = p_source_cook_id;
  end if;
  -- 沒給、來源版本也沒有：照菜名比對字典（和紀錄發佈時一樣），不叫 AI
  if v_dish is null then
    v_dish := coalesce(private.match_dish(v_title), private.match_dish_suffix(v_title));
  end if;
  -- 朋友已分享、看得到、不是自己的、沒刪除的想做
  if p_source_wish_id is not null and not exists (
    select 1 from public.wishes sw
    where sw.id = p_source_wish_id and sw.user_id <> v_user and sw.shared_to_feed and sw.deleted_at is null
      and private.can_view_post(v_user, sw.id)
  ) then
    raise exception 'source_invalid' using errcode = '23514', detail = 'not_found';
  end if;
  -- 清單都要是自己沒刪除的，否則整筆不存
  if exists (
    select 1 from unnest(v_collections) x(id)
    where not exists (select 1 from public.wish_collections c where c.id = x.id and c.user_id = v_user and c.deleted_at is null)
  ) then
    raise exception 'collection_not_found' using errcode = 'P0002';
  end if;

  insert into public.wishes (id, user_id, title, note, dish_id, source_cook_id, ancestor_id, shared_to_feed, share_text, source_wish_id)
    values (p_id, v_user, v_title, nullif(btrim(p_note), ''), v_dish, p_source_cook_id, p_ancestor_id,
            coalesce(p_shared, false), nullif(btrim(p_share_text), ''), p_source_wish_id)
    returning * into v_wish;

  insert into public.wish_collection_items (collection_id, wish_id, user_id)
    select distinct x.id, p_id, v_user from unnest(v_collections) x(id)
    on conflict do nothing;
  return v_wish;
end;
$$;

--
-- Name: admin_correct_dish(uuid, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_correct_dish(p_admin uuid, p_name text, p_dish_id text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_key text := lower(btrim(coalesce(p_name, '')));
  v_to jsonb;
  v_from jsonb;
  v_ids uuid[];
begin
  perform private.assert_admin(p_admin);
  select jsonb_build_object('id', d.id, 'name', d.name) into v_to
    from public.dishes d where d.id = p_dish_id and not d.deprecated;
  if v_to is null then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  -- 只有一個人寫過的菜名在後台看不到，也不能改
  if not exists (select 1 from private.shared_cook_titles() t where t.title_key = v_key) then
    raise exception 'dish_name_not_found' using errcode = 'P0002';
  end if;

  -- 最近刪除的也一起改，復原之後才會一致
  with roots as (
    select distinct coalesce(v.branched_from_version_id, v.id) as id
    from public.cooks c join public.versions v on v.id = c.version_id
    where lower(btrim(c.title)) = v_key and c.status = 'published' and c.purged_at is null
  ), locked as (
    select v.id from public.versions v
    where v.id in (select r.id from roots r) or v.branched_from_version_id in (select r.id from roots r)
    order by v.id for update
  )
  select array_agg(l.id) into v_ids from locked l;

  select jsonb_agg(f.dish order by f.dish ->> 'id') into v_from from (
    select distinct case when d.id is null then 'null'::jsonb else jsonb_build_object('id', d.id, 'name', d.name) end as dish
    from public.versions v left join public.dishes d on d.id = v.dish_id
    where v.id = any (v_ids)
  ) f;

  update public.versions v set dish_id = p_dish_id, dish_matched_by = 'admin'
    where v.id = any (v_ids) and (v.dish_id, v.dish_matched_by) is distinct from (p_dish_id, 'admin');
  delete from private.version_dish_objections o where o.version_id = any (v_ids);

  -- 只記從哪一道改成哪一道，不記菜名原文，也不記改了幾筆
  perform private.audit_admin(p_admin, 'dish.correct', null, null, jsonb_build_object('from', v_from, 'to', v_to));
end;
$$;

--
-- Name: admin_create_invite(uuid, uuid, text, text, boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_create_invite(p_admin uuid, p_id uuid, p_note text DEFAULT NULL::text, p_plan text DEFAULT 'free'::text, p_befriend_inviter boolean DEFAULT true) RETURNS TABLE(invite_id uuid, token text, expires_at timestamp with time zone)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_row record;
begin
  perform private.assert_admin(p_admin);
  select * into v_row from public.create_invite(p_id, p_note, p_plan, p_befriend_inviter, p_admin);
  perform private.audit_admin(p_admin, 'invite.send', 'invite', p_id::text,
    jsonb_build_object('plan', p_plan, 'befriend_inviter', p_befriend_inviter));
  return query select v_row.invite_id, v_row.token, v_row.expires_at;
end;
$$;

--
-- Name: admin_extend_invite(uuid, uuid, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_extend_invite(p_admin uuid, p_invite_id uuid, p_days integer) RETURNS timestamp with time zone
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_inv public.invites;
  v_expires timestamptz;
begin
  perform private.assert_admin(p_admin);
  if p_days is null or p_days not between 1 and 60 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  select * into v_inv from public.invites i where i.id = p_invite_id for update;
  if not found or v_inv.status <> 'pending' then
    raise exception 'invite_not_usable' using errcode = 'P0001';
  end if;
  if v_inv.expires_at <= now() then
    perform private.assert_invite_capacity(p_invite_id);
  end if;
  v_expires := greatest(v_inv.expires_at, now()) + make_interval(days => p_days);
  update public.invites i set expires_at = v_expires where i.id = p_invite_id;
  perform private.audit_admin(p_admin, 'invite.extend', 'invite', p_invite_id::text, jsonb_build_object('days', p_days));
  return v_expires;
end;
$$;

--
-- Name: admin_get_ai_protection(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_get_ai_protection(p_admin uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform private.assert_admin(p_admin);
  return (
    select jsonb_build_object(
      'protection', c.ai_protection,
      'ai_monthly_budget_usd', c.ai_monthly_budget_usd,
      'ai_budget_alert_ratio', c.ai_budget_alert_ratio,
      'console', jsonb_build_object(
        'hard_cap_usd', (c.ai_protection ->> 'consoleHardCapUsd')::numeric,
        'budget_usd', c.ai_monthly_budget_usd,
        'margin_usd', (c.ai_protection ->> 'consoleHardCapUsd')::numeric - c.ai_monthly_budget_usd,
        'budget_within_cap', c.ai_monthly_budget_usd <= (c.ai_protection ->> 'consoleHardCapUsd')::numeric
      )
    )
    from public.app_config c
  );
end;
$$;

--
-- Name: admin_get_ai_usage(uuid, timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_get_ai_usage(p_admin uuid, p_now timestamp with time zone DEFAULT now()) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_month text := to_char(p_now at time zone 'utc', 'YYYY-MM');
  v_start timestamptz := date_trunc('month', p_now at time zone 'utc') at time zone 'utc';
  v_budget jsonb := private.ai_budget_state(p_now);
  v_cap numeric;
begin
  perform private.assert_admin(p_admin);
  select (c.ai_protection ->> 'consoleHardCapUsd')::numeric into v_cap from public.app_config c;
  return jsonb_build_object(
    'month', v_month,
    'spent_usd', v_budget -> 'spent_usd',
    'budget_usd', v_budget -> 'budget_usd',
    'ratio', v_budget -> 'ratio',
    'state', v_budget ->> 'state',
    'call_count', coalesce((select m.call_count from public.ai_spend_monthly m where m.month = v_month and m.scope = 'global'), 0),
    'console', jsonb_build_object(
      'hard_cap_usd', v_cap,
      'budget_usd', v_budget -> 'budget_usd',
      'margin_usd', v_cap - (v_budget ->> 'budget_usd')::numeric,
      'spent_vs_cap_ratio', case when v_cap > 0 then round((v_budget ->> 'spent_usd')::numeric / v_cap, 4) else null end
    ),
    'open_alert_count', (select count(*) from public.ai_usage_alerts a where a.resolved_at is null),
    'paused_user_count', (select count(*) from public.user_profiles p where p.ai_paused),
    'by_task', coalesce((
      select jsonb_agg(jsonb_build_object(
        'task', t.task, 'model', t.model, 'calls', t.calls, 'failures', t.failures, 'cost_usd', t.cost,
        'input_tokens', t.inp, 'output_tokens', t.outp, 'cache_read_tokens', t.cread, 'cache_write_tokens', t.cwrite,
        'passed', t.passed, 'rewritten', t.rewritten, 'blocked', t.blocked
      ) order by t.cost desc, t.task, t.model)
      from (
        select r.task, r.model, count(*) as calls, count(*) filter (where not r.ok) as failures, sum(r.cost_usd) as cost,
          sum(r.input_tokens) as inp, sum(r.output_tokens) as outp, sum(r.cache_read_tokens) as cread, sum(r.cache_write_tokens) as cwrite,
          count(*) filter (where r.outcome = 'passed') as passed,
          count(*) filter (where r.outcome = 'rewritten') as rewritten,
          count(*) filter (where r.outcome = 'blocked') as blocked
        from public.ai_usage_records r
        where r.created_at >= v_start and r.created_at < v_start + interval '1 month'
        group by r.task, r.model
      ) t
    ), '[]'::jsonb),
    'top_users', coalesce((
      select jsonb_agg(jsonb_build_object(
        'user_id', t.user_id, 'display_name', t.display_name, 'cost_usd', t.total_usd, 'calls', t.call_count
      ) order by t.total_usd desc)
      from (
        select m.user_id, idn.display_name, m.total_usd, m.call_count
        from public.ai_spend_monthly m
        left join public.user_identities idn on idn.user_id = m.user_id
        where m.month = v_month and m.scope = 'user'
        order by m.total_usd desc
        limit 10
      ) t
    ), '[]'::jsonb)
  );
end;
$$;

--
-- Name: admin_get_config(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_get_config(p_admin uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform private.assert_admin(p_admin);
  return (
    select jsonb_build_object(
      'max_users', c.max_users,
      'invite_quota', c.invite_quota,
      'soft_delete_retention_days', c.soft_delete_retention_days,
      'ai_enabled', c.ai_enabled,
      'ai_monthly_budget_usd', c.ai_monthly_budget_usd,
      'registered_count', (select count(*) from public.user_profiles),
      'pending_invite_count', (select count(*) from public.invites i where i.status = 'pending' and i.expires_at > now())
    )
    from public.app_config c
  );
end;
$$;

--
-- Name: admin_get_engagement(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_get_engagement(p_admin uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_today date := (now() at time zone 'Asia/Taipei')::date;
  -- 圖畫 12 週；往前多讀 27 天，第一天的 MAU 才算得完整
  v_from date := v_today - 83;
  v_read_from date := v_today - 83 - 27;
  v_month date := v_today - 27;
  v_month_at timestamptz := v_month::timestamp at time zone 'Asia/Taipei';
  -- 從哪一天開始有「打開 App」的紀錄：更早的日子是不知道，不是 0
  v_first date := (select (min(e.at) at time zone 'Asia/Taipei')::date from public.product_events e where e.name = 'app.open');
begin
  perform private.assert_admin(p_admin);
  return (
    with opens as materialized (
      -- 一人一天一列。分析 ID 只在這裡對回使用者，用來和紀錄、好友一起算人數；不回傳
      select a.user_id, (e.at at time zone 'Asia/Taipei')::date as day, bool_or(e.installed) as installed
      from public.product_events e
      join public.analytics_identities a on a.analytics_id = e.analytics_id
      where e.name = 'app.open' and e.at >= v_read_from::timestamp at time zone 'Asia/Taipei'
      group by 1, 2
    ),
    -- 每次打開讓這個人在往後 7 天、28 天都算活躍，到他下一次打開為止：同一天一個人只會落在一段裡，不用去重
    spans as materialized (
      select o.user_id, o.day,
             least(o.day + 7, lead(o.day) over w) as week_end,
             least(o.day + 28, lead(o.day) over w) as month_end
      from opens o
      window w as (partition by o.user_id order by o.day)
    ),
    daily as (
      select d.day,
             count(*) filter (where s.day = d.day) as dau,
             count(*) filter (where s.week_end > d.day) as wau,
             count(s.user_id) as mau
      from (select v_from + n as day from generate_series(0, 83) n) d
      left join spans s on s.day <= d.day and s.month_end > d.day
      where d.day >= v_first
      group by d.day
    ),
    members as (
      select p.user_id, (p.created_at at time zone 'Asia/Taipei')::date as joined
      from public.user_profiles p
    ),
    friends as (
      select m.user_id, count(f.user_id) as n
      from members m
      left join (
        select user_low_id as user_id from public.friendships where status = 'accepted'
        union all
        select user_high_id from public.friendships where status = 'accepted'
      ) f on f.user_id = m.user_id
      group by m.user_id
    ),
    live_cooks as (
      select c.id, c.user_id, c.visibility, c.published_at,
             exists (select 1 from public.cook_sources s where s.cook_id = c.id and s.kind = 'continue') as continued
      from public.cooks c
      where c.status = 'published' and c.deleted_at is null and c.purged_at is null and c.user_id is not null
        and c.published_at >= v_from::timestamp at time zone 'Asia/Taipei'
    ),
    -- 對別人的動態或在留言裡回應：反應、留言、留言的愛心
    responses as (
      select r.user_id, r.post_id, 'reaction' as kind, r.created_at from public.reactions r
        where r.created_at >= v_from::timestamp at time zone 'Asia/Taipei'
      union all
      select c.user_id, c.post_id, 'comment', c.created_at from public.comments c
        where c.deleted_at is null and c.user_id is not null and c.created_at >= v_from::timestamp at time zone 'Asia/Taipei'
      union all
      select h.user_id, null, 'reaction', h.created_at from public.comment_reactions h
        where h.created_at >= v_from::timestamp at time zone 'Asia/Taipei'
    ),
    recent_wishes as (
      select w.user_id, w.shared_to_feed, w.created_at from public.wishes w
      where w.deleted_at is null and w.created_at >= v_from::timestamp at time zone 'Asia/Taipei'
    ),
    -- 最近 28 天打開過 App 的人，各做過什麼
    active as (
      select o.user_id, max(o.day) as last_day, count(*) as days, bool_or(o.installed) as installed,
             o.user_id in (select s.user_id from public.push_subscriptions s) as push,
             o.user_id in (select f.user_id from friends f where f.n > 0) as has_friend,
             o.user_id in (select i.invited_by from public.invites i where i.counts_toward_quota and i.invited_by is not null) as invited,
             o.user_id in (select c.user_id from live_cooks c where c.published_at >= v_month_at) as cooked,
             o.user_id in (select c.user_id from live_cooks c where c.published_at >= v_month_at and c.continued) as continued,
             o.user_id in (select w.user_id from recent_wishes w where w.created_at >= v_month_at) as wished,
             o.user_id in (select w.user_id from recent_wishes w where w.created_at >= v_month_at and w.shared_to_feed) as wish_shared,
             o.user_id in (select r.user_id from responses r where r.created_at >= v_month_at) as responded
      from opens o join members m on m.user_id = o.user_id
      where o.day between v_month and v_today
      group by o.user_id
    ),
    -- 12 週，每 7 天一段，最後一段含今天（和開工門檻同一種切法）
    weeks as (
      select v_from + n * 7 as starts_on,
             (v_from + n * 7)::timestamp at time zone 'Asia/Taipei' as start_at,
             (v_from + n * 7 + 7)::timestamp at time zone 'Asia/Taipei' as end_at
      from generate_series(0, 11) n
    ),
    -- 朋友看得到的紀錄：別人回應了幾次（自己的不算）
    shared as (
      select c.id, count(r.user_id) as n
      from live_cooks c
      left join responses r on r.post_id = c.id and r.user_id <> c.user_id
      where c.visibility = 'friends' and c.published_at >= v_month_at
      group by c.id
    ),
    -- 註冊後第 n 週（第 0 週是註冊那 7 天）還有沒有打開。只算那一週已經過完、而且整週都有打開紀錄的人
    kept as (
      select k.n, count(*) as eligible, count(b.user_id) as returned
      from generate_series(1, 8) k(n)
      join members m on m.joined + k.n * 7 + 6 < v_today and m.joined + k.n * 7 >= greatest(v_first, v_read_from)
      left join (select distinct o.user_id, (o.day - m2.joined) / 7 as n from opens o join members m2 on m2.user_id = o.user_id where o.day >= m2.joined) b
        on b.user_id = m.user_id and b.n = k.n
      group by k.n
    )
    select jsonb_build_object(
      'today', v_today,
      'first_open_on', v_first,
      'users', (select count(*) from members),
      -- 紀錄還沒滿 7 天、28 天時，那一天的 WAU、MAU 不完整，回空的
      'daily', coalesce((
        select jsonb_agg(jsonb_build_object(
          'day', d.day, 'dau', d.dau,
          'wau', case when d.day - 6 >= v_first then d.wau end,
          'mau', case when d.day - 27 >= v_first then d.mau end
        ) order by d.day) from daily d
      ), '[]'::jsonb),
      'active', (
        select jsonb_build_object(
          'today', count(*) filter (where a.last_day = v_today),
          'week', count(*) filter (where a.last_day > v_today - 7),
          'month', count(*),
          'installed', count(*) filter (where a.installed),
          'push', count(*) filter (where a.push),
          'has_friend', count(*) filter (where a.has_friend),
          'invited', count(*) filter (where a.invited),
          'cooked', count(*) filter (where a.cooked),
          'continued', count(*) filter (where a.continued),
          'wished', count(*) filter (where a.wished),
          'responded', count(*) filter (where a.responded),
          -- 三種參與方式，一個人只算一種
          'sharers', count(*) filter (where a.cooked or a.wish_shared),
          'responders', count(*) filter (where a.responded and not (a.cooked or a.wish_shared)),
          -- 28 天內有幾天打開
          'days', jsonb_build_array(
            count(*) filter (where a.days = 1),
            count(*) filter (where a.days between 2 and 3),
            count(*) filter (where a.days between 4 and 7),
            count(*) filter (where a.days between 8 and 14),
            count(*) filter (where a.days >= 15)
          ),
          'open_days', coalesce(sum(a.days), 0)
        ) from active a
      ),
      'friends', (
        select jsonb_build_object(
          'average', coalesce(round(avg(f.n), 1), 0),
          'median', coalesce(percentile_cont(0.5) within group (order by f.n), 0),
          'buckets', jsonb_build_array(
            count(*) filter (where f.n = 0),
            count(*) filter (where f.n = 1),
            count(*) filter (where f.n = 2),
            count(*) filter (where f.n between 3 and 5),
            count(*) filter (where f.n between 6 and 10),
            count(*) filter (where f.n between 11 and 20),
            count(*) filter (where f.n > 20)
          )
        ) from friends f
      ),
      'friendships', (select count(*) from public.friendships f where f.status = 'accepted'),
      -- 使用者自己發的邀請連結（管理員從後台發的不算）
      'invites', (
        select jsonb_build_object('created', count(*), 'accepted', count(*) filter (where i.status = 'accepted'))
        from public.invites i where i.counts_toward_quota and i.invited_by is not null
      ),
      'shared_cooks', (
        select jsonb_build_object('count', count(*), 'answered', count(*) filter (where s.n > 0), 'responses', coalesce(sum(s.n), 0))
        from shared s
      ),
      'weekly', (
        select jsonb_agg(jsonb_build_object(
          'starts_on', w.starts_on,
          'cooks', (select count(*) from live_cooks c where c.published_at >= w.start_at and c.published_at < w.end_at),
          'wishes', (select count(*) from recent_wishes x where x.created_at >= w.start_at and x.created_at < w.end_at),
          'reactions', (select count(*) from responses r where r.kind = 'reaction' and r.created_at >= w.start_at and r.created_at < w.end_at),
          'comments', (select count(*) from responses r where r.kind = 'comment' and r.created_at >= w.start_at and r.created_at < w.end_at),
          'friendships', (select count(*) from public.friendships f where f.status = 'accepted' and f.accepted_at >= w.start_at and f.accepted_at < w.end_at),
          'users', (select count(*) from members m where m.joined < w.starts_on + 7)
        ) order by w.starts_on) from weeks w
      ),
      -- 不到 5 個人時不回
      'retention', coalesce((
        select jsonb_agg(jsonb_build_object('week', k.n, 'eligible', k.eligible, 'returned', k.returned) order by k.n)
        from kept k where k.eligible >= 5
      ), '[]'::jsonb)
    )
  );
end;
$$;

--
-- Name: admin_get_gates(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_get_gates(p_admin uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_today date := (now() at time zone 'Asia/Taipei')::date;
  -- 最近 28 天的第一天
  v_from date := v_today - 27;
  v_from_at timestamptz := v_from::timestamp at time zone 'Asia/Taipei';
begin
  perform private.assert_admin(p_admin);
  return (
    with recursive live as (
      select c.id, c.user_id, c.version_id, c.published_at
      from public.cooks c
      where c.status = 'published' and c.deleted_at is null and c.purged_at is null and c.user_id is not null
    ),
    weeks as (
      select n,
             v_from + n * 7 as starts_on,
             (v_from + n * 7)::timestamp at time zone 'Asia/Taipei' as start_at,
             (v_from + n * 7 + 7)::timestamp at time zone 'Asia/Taipei' as end_at
      from generate_series(0, 3) as n
    ),
    dish_authors as (
      select v.dish_id, count(distinct l.user_id) as authors
      from live l join public.versions v on v.id = l.version_id
      where v.dish_id is not null
      group by v.dish_id
    ),
    -- 族譜是版本的樹：版本接著某個版本。刪掉的中間節點還在（血緣不斷），所以包含刪除與墓碑
    edges as (
      select c.version_id as child, src.version_id as parent,
             c.deleted_at is null and c.purged_at is null and c.user_id is not null as is_live
      from public.cook_sources s
      join public.cooks c on c.id = s.cook_id and c.status = 'published'
      join public.cooks src on src.id = s.source_cook_id
      where s.kind = 'continue'
    ),
    -- 還在的接著做往上找到的每一代（來源一定比較早發佈，不會繞成圈）
    walk as (
      select e.parent as ancestor from edges e where e.is_live
      union
      select e.parent from walk w join edges e on e.child = w.ancestor
    )
    select jsonb_build_object(
      'active_users', (select count(distinct l.user_id) from live l where l.published_at >= v_from_at),
      'weekly_cooks', (
        select jsonb_agg(jsonb_build_object(
          'starts_on', w.starts_on,
          'cooks', (select count(*) from live l where l.published_at >= w.start_at and l.published_at < w.end_at)
        ) order by w.n)
        from weeks w
      ),
      'total_cooks', (select count(*) from live),
      'dishes_by_2', (select count(*) from dish_authors d where d.authors >= 2),
      'dishes_by_3', (select count(*) from dish_authors d where d.authors >= 3),
      'continue_cooks', (
        select count(*) from public.cook_sources s join live l on l.id = s.cook_id where s.kind = 'continue'
      ),
      -- 傳到第二代：原作（第一代）被接著做一手就算。一條以起頭的原作算，多人接著做只算一條
      'second_gen_chains', (
        select count(distinct w.ancestor) from walk w
        where not exists (select 1 from edges e where e.child = w.ancestor)
      )
    )
  );
end;
$$;

--
-- Name: admin_get_overview(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_get_overview(p_admin uuid) RETURNS jsonb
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

--
-- Name: admin_get_perf(uuid, integer, text, boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_get_perf(p_admin uuid, p_days integer DEFAULT 7, p_platform text DEFAULT NULL::text, p_installed boolean DEFAULT NULL::boolean) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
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

--
-- Name: admin_get_product_metrics(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_get_product_metrics(p_admin uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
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

--
-- Name: admin_is_admin(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_is_admin(p_user uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select exists (
    select 1 from public.user_profiles p
    where p.user_id = p_user and p.status = 'active' and p.role = 'system_admin'
  );
$$;

--
-- Name: admin_list_ai_alerts(uuid, text, integer, timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_list_ai_alerts(p_admin uuid, p_status text DEFAULT 'open'::text, p_limit integer DEFAULT 50, p_before timestamp with time zone DEFAULT NULL::timestamp with time zone) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform private.assert_admin(p_admin);
  if p_status not in ('open', 'resolved', 'all') then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  return coalesce((
    select jsonb_agg(t.row order by t.created_at desc, t.id desc)
    from (
      select a.id, a.created_at, jsonb_build_object(
        'id', a.id,
        'user_id', a.user_id,
        'display_name', idn.display_name,
        'ai_paused', p.ai_paused,
        'kind', a.kind,
        'detail', a.detail,
        'created_at', a.created_at,
        'resolved_at', a.resolved_at,
        'resolved_by_name', rn.display_name,
        'resolution', a.resolution
      ) as row
      from public.ai_usage_alerts a
      left join public.user_identities idn on idn.user_id = a.user_id
      left join public.user_profiles p on p.user_id = a.user_id
      left join public.user_identities rn on rn.user_id = a.resolved_by
      where (p_before is null or a.created_at < p_before)
        and case p_status when 'open' then a.resolved_at is null when 'resolved' then a.resolved_at is not null else true end
      order by a.created_at desc, a.id desc
      limit least(greatest(coalesce(p_limit, 50), 1), 200)
    ) t
  ), '[]'::jsonb);
end;
$$;

--
-- Name: admin_list_ai_matched_dishes(uuid, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_list_ai_matched_dishes(p_admin uuid, p_limit integer DEFAULT 100) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform private.assert_admin(p_admin);
  return coalesce((
    select jsonb_agg(jsonb_build_object('name', r.name, 'dish_id', r.dish_id, 'dish_name', r.dish_name)
                     order by r.user_count desc, r.name, r.dish_id)
    from (
      select min(btrim(c.title)) as name, d.id as dish_id, d.name as dish_name, t.user_count
      from private.shared_cook_titles() t
      join public.cooks c on lower(btrim(c.title)) = t.title_key
        and c.status = 'published' and c.deleted_at is null and c.purged_at is null and c.user_id is not null
      join public.versions v on v.id = c.version_id and v.dish_matched_by = 'ai'
      join public.dishes d on d.id = v.dish_id
      group by t.title_key, t.user_count, d.id, d.name
      order by t.user_count desc, name, d.id
      limit least(greatest(coalesce(p_limit, 100), 1), 200)
    ) r
  ), '[]'::jsonb);
end;
$$;

--
-- Name: admin_list_audit_logs(uuid, integer, timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_list_audit_logs(p_admin uuid, p_limit integer DEFAULT 50, p_before timestamp with time zone DEFAULT NULL::timestamp with time zone) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform private.assert_admin(p_admin);
  return coalesce((
    select jsonb_agg(row order by (row ->> 'created_at') desc, (row ->> 'id') desc)
    from (
      select jsonb_build_object(
        'id', l.id,
        'admin_user_id', l.admin_user_id,
        'admin_name', idn.display_name,
        'action', l.action,
        'target_type', l.target_type,
        'target_id', l.target_id,
        'detail', l.detail,
        'created_at', l.created_at
      ) as row
      from public.admin_audit_logs l
      left join public.user_identities idn on idn.user_id = l.admin_user_id
      where p_before is null or l.created_at < p_before
      order by l.created_at desc, l.id desc
      limit least(greatest(coalesce(p_limit, 50), 1), 200)
    ) t
  ), '[]'::jsonb);
end;
$$;

--
-- Name: admin_list_disputed_dishes(uuid, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_list_disputed_dishes(p_admin uuid, p_limit integer DEFAULT 100) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform private.assert_admin(p_admin);
  return coalesce((
    select jsonb_agg(jsonb_build_object('name', r.name, 'dish_id', r.dish_id, 'dish_name', r.dish_name, 'ai_names', r.ai_names)
                     order by r.user_count desc, r.name, r.dish_id)
    from (
      select min(btrim(c.title)) as name, d.id as dish_id, d.name as dish_name, t.user_count,
             jsonb_agg(distinct o.name) as ai_names
      from private.version_dish_objections o
      join public.versions v on v.id = o.version_id and v.dish_matched_by = 'suffix' and v.dish_id = o.dish_id
      join public.dishes d on d.id = v.dish_id
      join public.cooks c on c.version_id = v.id
        and c.status = 'published' and c.deleted_at is null and c.purged_at is null and c.user_id is not null
      join private.shared_cook_titles() t on t.title_key = lower(btrim(c.title))
      -- 字典補了別名之後，AI 說的可能就是現在這一道
      where private.match_dish(o.name) is distinct from o.dish_id
      group by t.title_key, t.user_count, d.id, d.name
      order by t.user_count desc, name, d.id
      limit least(greatest(coalesce(p_limit, 100), 1), 200)
    ) r
  ), '[]'::jsonb);
end;
$$;

--
-- Name: admin_list_errors(uuid, integer, boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_list_errors(p_admin uuid, p_days integer DEFAULT 7, p_critical_only boolean DEFAULT false) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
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

--
-- Name: admin_list_feedback(uuid, text, timestamp with time zone, uuid, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_list_feedback(p_admin uuid, p_status text DEFAULT 'new'::text, p_before_created_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 30) RETURNS TABLE(id uuid, kind text, message text, screenshot_count integer, screenshots_deleted_at timestamp with time zone, app_version text, platform text, installed boolean, status text, reply text, handled_at timestamp with time zone, created_at timestamp with time zone, user_id uuid, display_name text, avatar_path text)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 30), 1), 100);
begin
  perform private.assert_admin(p_admin);
  if p_status is null or p_status not in ('new', 'done') then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  return query
  select f.id, f.kind, f.message, f.screenshot_count, f.screenshots_deleted_at, f.app_version, f.platform, f.installed,
    f.status, f.reply, f.handled_at, f.created_at, f.user_id, i.display_name,
    (select p.thumb_path from public.photos p where p.owner_type = 'avatar' and p.owner_id = f.user_id limit 1)
  from public.feedback f
  left join public.user_identities i on i.user_id = f.user_id
  where f.status = p_status
    and (p_before_created_at is null
      or (f.created_at, f.id) < (p_before_created_at, coalesce(p_before_id, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)))
  order by f.created_at desc, f.id desc
  limit v_limit;
end;
$$;

--
-- Name: admin_list_invites(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_list_invites(p_admin uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform private.assert_admin(p_admin);
  return coalesce((
    select jsonb_agg(row order by (row ->> 'created_at') desc)
    from (
      select jsonb_build_object(
        'id', i.id,
        'note', i.note,
        'plan', i.plan,
        'state', case when i.status = 'pending' and i.expires_at <= now() then 'expired' else i.status end,
        'befriend_inviter', i.befriend_inviter,
        'counts_toward_quota', i.counts_toward_quota,
        'inviter_name', idn.display_name,
        'expires_at', i.expires_at,
        'created_at', i.created_at,
        'accepted_at', i.accepted_at
      ) as row
      from public.invites i
      left join public.user_identities idn on idn.user_id = i.invited_by
    ) t
  ), '[]'::jsonb);
end;
$$;

--
-- Name: admin_list_seasonal_cards(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_list_seasonal_cards(p_admin uuid) RETURNS TABLE(id uuid, year smallint, month smallint, status text, source text, title text, body text, edited_at timestamp with time zone, published_at timestamp with time zone, holidays jsonb, long_weekends jsonb, links jsonb)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform private.assert_admin(p_admin);
  return query
  select c.id, c.year, c.month, c.status, c.source, c.title, c.body, c.edited_at, c.published_at,
    coalesce((
      select jsonb_agg(jsonb_build_object('id', h.holiday_id, 'date', h.date) order by h.date, h.holiday_id)
      from private.calendar_holidays(make_date(c.year, c.month, 1), (make_date(c.year, c.month, 1) + interval '1 month')::date - 1) h
    ), '[]'::jsonb),
    coalesce((
      select jsonb_agg(jsonb_build_object('start', w.start_date, 'end', w.end_date, 'notes', to_jsonb(w.notes)) order by w.start_date)
      from private.calendar_long_weekends(make_date(c.year, c.month, 1), (make_date(c.year, c.month, 1) + interval '1 month')::date - 1) w
    ), '[]'::jsonb),
    coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', l.id, 'item_name', l.item_name, 'title', l.title, 'url', l.url, 'source', l.source,
          'published_month', l.published_month, 'hidden', l.hidden_at is not null)
          order by l.item_name, l.position, l.id)
      from public.seasonal_links l where l.year = c.year and l.month = c.month
    ), '[]'::jsonb)
  from public.seasonal_cards c
  order by c.year desc, c.month desc;
end;
$$;

--
-- Name: admin_list_unmatched_dishes(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_list_unmatched_dishes(p_admin uuid, p_status text DEFAULT 'new'::text) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform private.assert_admin(p_admin);
  if p_status not in ('new', 'seen', 'skip', 'all') then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
        'name_key', u.name_key, 'name', u.name, 'review_status', u.review_status,
        'suggestion', case when s.name_key is not null then jsonb_build_object(
          'kind', s.kind, 'dish_id', s.dish_id, 'dish_name', d.name, 'new_name', s.new_name, 'reason', s.reason,
          'issue', s.issue, 'issue_dish_name', x.name) end)
      order by u.user_count desc, u.name_key)
    from private.reviewable_dish_names() u
    left join private.live_dish_suggestions() s on s.name_key = u.name_key
    left join public.dishes d on d.id = s.dish_id
    left join public.dishes x on x.id = s.issue_dish_id
    where p_status = 'all' or u.review_status = p_status
  ), '[]'::jsonb);
end;
$$;

--
-- Name: admin_list_users(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_list_users(p_admin uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_quota integer := (select c.invite_quota from public.app_config c);
begin
  perform private.assert_admin(p_admin);
  return coalesce((
    select jsonb_agg(row order by (row ->> 'created_at') desc)
    from (
      select jsonb_build_object(
        'user_id', p.user_id,
        'email', u.email,
        'display_name', i.display_name,
        'role', p.role,
        'status', p.status,
        'plan', coalesce(e.plan, 'free'),
        'ai_paused', p.ai_paused,
        'fair_use_override', e.fair_use_override,
        'created_at', p.created_at,
        'last_active_at', greatest(p.last_active_at, u.last_sign_in_at),
        'accepted_via', inv.accepted_via,
        'invite_remaining', greatest(v_quota - private.invite_quota_used(p.user_id), 0)
      ) as row
      from public.user_profiles p
      join auth.users u on u.id = p.user_id
      left join public.user_identities i on i.user_id = p.user_id
      left join public.invites inv on inv.id = p.invite_id
      left join public.entitlements e on e.user_id = p.user_id
    ) t
  ), '[]'::jsonb);
end;
$$;

--
-- Name: admin_mark_errors_seen(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_mark_errors_seen(p_admin uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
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

--
-- Name: admin_regenerate_invite(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_regenerate_invite(p_admin uuid, p_invite_id uuid) RETURNS TABLE(invite_id uuid, token text, expires_at timestamp with time zone)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_inv public.invites;
  v_token text := private.new_invite_token();
  v_expires timestamptz := now() + interval '14 days';
begin
  perform private.assert_admin(p_admin);
  select * into v_inv from public.invites i where i.id = p_invite_id for update;
  if not found or v_inv.status <> 'pending' then
    raise exception 'invite_not_usable' using errcode = 'P0001';
  end if;
  if v_inv.expires_at <= now() then
    perform private.assert_invite_capacity(p_invite_id);
  end if;

  update public.invites i
    set token = v_token, expires_at = v_expires, link_regenerated_at = now(),
        code_hash = null, code_expires_at = null
    where i.id = p_invite_id;
  perform private.audit_admin(p_admin, 'invite.regenerate', 'invite', p_invite_id::text);
  return query select p_invite_id, v_token, v_expires;
end;
$$;

--
-- Name: admin_resolve_ai_alert(uuid, uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_resolve_ai_alert(p_admin uuid, p_alert_id uuid, p_resolution text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_alert public.ai_usage_alerts;
begin
  perform private.assert_admin(p_admin);
  if p_resolution not in ('ok', 'override_raised', 'ai_paused') then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  select * into v_alert from public.ai_usage_alerts a where a.id = p_alert_id for update;
  if not found then
    raise exception 'alert_not_found' using errcode = 'P0002';
  end if;
  update public.ai_usage_alerts a
    set resolved_at = now(), resolved_by = p_admin, resolution = p_resolution
    where a.id = p_alert_id and a.resolved_at is null;
  if found then
    perform private.audit_admin(p_admin, 'ai_alert.resolve', 'ai_alert', p_alert_id::text,
      jsonb_build_object('kind', v_alert.kind, 'resolution', p_resolution));
  end if;
end;
$$;

--
-- Name: admin_resolve_feedback(uuid, uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_resolve_feedback(p_admin uuid, p_id uuid, p_reply text DEFAULT NULL::text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
declare
  v_row public.feedback;
  v_reply text := nullif(regexp_replace(coalesce(p_reply, ''), '^\s+|\s+$', '', 'g'), '');
begin
  perform private.assert_admin(p_admin);
  if v_reply is not null and char_length(v_reply) > 300 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  select * into v_row from public.feedback f where f.id = p_id for update;
  if not found then
    raise exception 'feedback_not_found' using errcode = 'P0002';
  end if;
  -- 按兩次不會送第二則通知
  if v_row.status = 'done' then
    raise exception 'feedback_handled' using errcode = 'P0001';
  end if;
  update public.feedback f set status = 'done', reply = v_reply, handled_at = now() where f.id = p_id;
  if v_reply is not null then
    insert into public.notifications (user_id, type, actor_ids, actor_count, feedback_id)
      values (v_row.user_id, 'feedback_reply', '{}', 0, p_id);
  end if;
  -- 紀錄只寫有沒有回覆，不寫回覆與回報的文字
  perform private.audit_admin(p_admin, 'feedback.resolve', 'feedback', p_id::text, jsonb_build_object('replied', v_reply is not null));
end;
$_$;

--
-- Name: admin_review_dish_name(uuid, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_review_dish_name(p_admin uuid, p_name_key text, p_status text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform private.assert_admin(p_admin);
  if p_status not in ('new', 'seen', 'skip') then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  update public.unmatched_dish_names u set review_status = p_status, updated_at = now()
    where u.name_key = p_name_key and exists (select 1 from private.reviewable_dish_names() r where r.name_key = u.name_key);
  if not found then
    raise exception 'dish_name_not_found' using errcode = 'P0002';
  end if;
  perform private.audit_admin(p_admin, 'dish_name.review', 'dish_name', p_name_key, jsonb_build_object('status', p_status));
end;
$$;

--
-- Name: admin_revoke_invite(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_revoke_invite(p_admin uuid, p_invite_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform private.assert_admin(p_admin);
  update public.invites i set status = 'revoked', token = null, code_hash = null, code_expires_at = null
    where i.id = p_invite_id and i.status = 'pending';
  if not found then
    raise exception 'invite_not_usable' using errcode = 'P0001';
  end if;
  perform private.audit_admin(p_admin, 'invite.revoke', 'invite', p_invite_id::text);
end;
$$;

--
-- Name: admin_set_seasonal_link_hidden(uuid, uuid, boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_set_seasonal_link_hidden(p_admin uuid, p_id uuid, p_hidden boolean) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_row public.seasonal_links;
begin
  perform private.assert_admin(p_admin);
  if p_hidden is null then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  select * into v_row from public.seasonal_links l where l.id = p_id;
  if not found then
    raise exception 'seasonal_link_not_found' using errcode = 'P0002';
  end if;
  update public.seasonal_links l set hidden_at = case when p_hidden then now() end
    where l.url = v_row.url and (l.hidden_at is not null) <> p_hidden;
  if not found then
    return;
  end if;
  perform private.audit_admin(p_admin, case when p_hidden then 'seasonal_link.hide' else 'seasonal_link.restore' end, 'seasonal_link', p_id::text,
    jsonb_build_object('month', v_row.year || '-' || lpad(v_row.month::text, 2, '0'), 'item', v_row.item_name, 'title', v_row.title));
end;
$$;

--
-- Name: admin_set_user_ai_paused(uuid, uuid, boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_set_user_ai_paused(p_admin uuid, p_user_id uuid, p_paused boolean) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_target public.user_profiles;
begin
  perform private.assert_admin(p_admin);
  if p_paused is null then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  select * into v_target from public.user_profiles p where p.user_id = p_user_id for update;
  if not found then
    raise exception 'user_not_found' using errcode = 'P0002';
  end if;
  update public.user_profiles p set ai_paused = p_paused where p.user_id = p_user_id;
  perform private.audit_admin(p_admin, case when p_paused then 'user.ai_pause' else 'user.ai_resume' end, 'user', p_user_id::text);
end;
$$;

--
-- Name: admin_set_user_fair_use(uuid, uuid, numeric, numeric, boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_set_user_fair_use(p_admin uuid, p_user_id uuid, p_daily_usd numeric DEFAULT NULL::numeric, p_monthly_usd numeric DEFAULT NULL::numeric, p_clear boolean DEFAULT false) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_old jsonb;
  v_new jsonb;
begin
  perform private.assert_admin(p_admin);
  if not p_clear and p_daily_usd is null and p_monthly_usd is null then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if (p_daily_usd is not null and p_daily_usd not between 0 and 100000)
     or (p_monthly_usd is not null and p_monthly_usd not between 0 and 100000) then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if not exists (select 1 from public.user_profiles p where p.user_id = p_user_id) then
    raise exception 'user_not_found' using errcode = 'P0002';
  end if;
  insert into public.entitlements (user_id) values (p_user_id) on conflict (user_id) do nothing;
  select e.fair_use_override into v_old from public.entitlements e where e.user_id = p_user_id for update;
  if p_clear then
    v_new := null;
  else
    v_new := coalesce(v_old, '{}'::jsonb)
      || case when p_daily_usd is null then '{}'::jsonb else jsonb_build_object('daily_usd', p_daily_usd) end
      || case when p_monthly_usd is null then '{}'::jsonb else jsonb_build_object('monthly_usd', p_monthly_usd) end;
  end if;
  update public.entitlements e set fair_use_override = v_new where e.user_id = p_user_id;
  perform private.audit_admin(p_admin, 'user.fair_use', 'user', p_user_id::text,
    jsonb_build_object('before', v_old, 'after', v_new));
  return v_new;
end;
$$;

--
-- Name: admin_set_user_plan(uuid, uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_set_user_plan(p_admin uuid, p_user_id uuid, p_plan text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_old text;
begin
  perform private.assert_admin(p_admin);
  if p_plan not in ('free', 'plus') then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if not exists (select 1 from public.user_profiles p where p.user_id = p_user_id) then
    raise exception 'user_not_found' using errcode = 'P0002';
  end if;
  insert into public.entitlements (user_id, plan) values (p_user_id, p_plan)
    on conflict (user_id) do nothing;
  select e.plan into v_old from public.entitlements e where e.user_id = p_user_id for update;
  update public.entitlements e set plan = p_plan where e.user_id = p_user_id;
  perform private.audit_admin(p_admin, 'user.plan', 'user', p_user_id::text,
    jsonb_build_object('before', v_old, 'after', p_plan));
end;
$$;

--
-- Name: admin_set_user_status(uuid, uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_set_user_status(p_admin uuid, p_user_id uuid, p_status text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_target public.user_profiles;
begin
  perform private.assert_admin(p_admin);
  if p_status not in ('active', 'suspended') then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if p_user_id = p_admin then
    raise exception 'cannot_target_self' using errcode = '22023';
  end if;
  select * into v_target from public.user_profiles p where p.user_id = p_user_id for update;
  if not found then
    raise exception 'user_not_found' using errcode = 'P0002';
  end if;
  if v_target.role = 'system_admin' then
    raise exception 'cannot_target_admin' using errcode = '22023';
  end if;
  update public.user_profiles p set status = p_status where p.user_id = p_user_id;
  perform private.audit_admin(p_admin,
    case p_status when 'suspended' then 'user.suspend' else 'user.restore' end, 'user', p_user_id::text);
end;
$$;

--
-- Name: admin_update_ai_protection(uuid, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_update_ai_protection(p_admin uuid, p_protection jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_old jsonb;
begin
  perform private.assert_admin(p_admin);
  if p_protection is null or not private.ai_protection_valid(p_protection) then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  select c.ai_protection into v_old from public.app_config c where c.id for update;
  update public.app_config c set ai_protection = p_protection where c.id;
  perform private.audit_admin(p_admin, 'ai_protection.update', 'app_config', null,
    jsonb_build_object('before', v_old, 'after', p_protection));
  return p_protection;
end;
$$;

--
-- Name: admin_update_config(uuid, integer, integer, boolean, numeric, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_update_config(p_admin uuid, p_max_users integer DEFAULT NULL::integer, p_soft_delete_retention_days integer DEFAULT NULL::integer, p_ai_enabled boolean DEFAULT NULL::boolean, p_ai_monthly_budget_usd numeric DEFAULT NULL::numeric, p_invite_quota integer DEFAULT NULL::integer) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_old public.app_config;
  v_new public.app_config;
begin
  perform private.assert_admin(p_admin);
  if (p_max_users is not null and p_max_users not between 1 and 1000)
     or (p_soft_delete_retention_days is not null and p_soft_delete_retention_days not between 1 and 365)
     or (p_ai_monthly_budget_usd is not null and p_ai_monthly_budget_usd not between 0 and 10000)
     or (p_invite_quota is not null and p_invite_quota not between 0 and 100) then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  select * into v_old from public.app_config c where c.id for update;
  update public.app_config c
    set max_users = coalesce(p_max_users, c.max_users),
        soft_delete_retention_days = coalesce(p_soft_delete_retention_days, c.soft_delete_retention_days),
        ai_enabled = coalesce(p_ai_enabled, c.ai_enabled),
        ai_monthly_budget_usd = coalesce(p_ai_monthly_budget_usd, c.ai_monthly_budget_usd),
        invite_quota = coalesce(p_invite_quota, c.invite_quota)
    where c.id
    returning * into v_new;
  perform private.audit_admin(p_admin, 'config.update', 'app_config', null, jsonb_build_object(
    'before', jsonb_build_object('max_users', v_old.max_users, 'invite_quota', v_old.invite_quota,
      'soft_delete_retention_days', v_old.soft_delete_retention_days,
      'ai_enabled', v_old.ai_enabled, 'ai_monthly_budget_usd', v_old.ai_monthly_budget_usd),
    'after', jsonb_build_object('max_users', v_new.max_users, 'invite_quota', v_new.invite_quota,
      'soft_delete_retention_days', v_new.soft_delete_retention_days,
      'ai_enabled', v_new.ai_enabled, 'ai_monthly_budget_usd', v_new.ai_monthly_budget_usd)
  ));
  return jsonb_build_object('max_users', v_new.max_users, 'invite_quota', v_new.invite_quota,
    'soft_delete_retention_days', v_new.soft_delete_retention_days,
    'ai_enabled', v_new.ai_enabled, 'ai_monthly_budget_usd', v_new.ai_monthly_budget_usd);
end;
$$;

--
-- Name: admin_update_seasonal_card(uuid, uuid, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_update_seasonal_card(p_admin uuid, p_id uuid, p_title text, p_body text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
declare
  v_row public.seasonal_cards;
  v_title text := regexp_replace(coalesce(p_title, ''), '^\s+|\s+$', '', 'g');
  v_body text := regexp_replace(coalesce(p_body, ''), '^\s+|\s+$', '', 'g');
begin
  perform private.assert_admin(p_admin);
  if v_title = '' or char_length(v_title) > 20 or v_body = '' or char_length(v_body) > 150 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  select * into v_row from public.seasonal_cards c where c.id = p_id for update;
  if not found then
    raise exception 'seasonal_card_not_found' using errcode = 'P0002';
  end if;
  if v_row.title = v_title and v_row.body = v_body then
    return;
  end if;
  update public.seasonal_cards c set title = v_title, body = v_body, edited_at = now() where c.id = p_id;
  perform private.audit_admin(p_admin, 'seasonal_card.update', 'seasonal_card', p_id::text,
    jsonb_build_object('month', v_row.year || '-' || lpad(v_row.month::text, 2, '0'), 'status', v_row.status));
end;
$_$;

--
-- Name: ai_budget_state(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.ai_budget_state() RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select private.ai_budget_state(now()) ->> 'state';
$$;

--
-- Name: ai_get_context(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.ai_get_context(p_user uuid) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select jsonb_build_object(
    'status', p.status,
    'ai_paused', p.ai_paused,
    'plan', coalesce(e.plan, 'free'),
    'ai_enabled', c.ai_enabled,
    'monthly_budget_usd', c.ai_monthly_budget_usd,
    'budget_alert_ratio', c.ai_budget_alert_ratio
  )
  from public.user_profiles p
  cross join public.app_config c
  left join public.entitlements e on e.user_id = p.user_id
  where p.user_id = p_user;
$$;

--
-- Name: ai_guard_check(uuid, boolean, timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.ai_guard_check(p_user uuid, p_background boolean DEFAULT false, p_now timestamp with time zone DEFAULT now()) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_cfg public.app_config;
  v_prot jsonb;
  v_budget jsonb;
  v_month text := to_char(p_now at time zone 'utc', 'YYYY-MM');
  v_day_start timestamptz := date_trunc('day', p_now at time zone 'utc') at time zone 'utc';
  v_plan text;
  v_override jsonb;
  v_daily_limit numeric;
  v_monthly_limit numeric;
  v_daily numeric;
  v_monthly numeric;
  v_hour_start timestamptz := date_trunc('hour', p_now);
  v_minute_start timestamptz := date_trunc('minute', p_now);
  v_count integer;
  v_blocked integer;
begin
  select * into v_cfg from public.app_config c where c.id;
  v_prot := v_cfg.ai_protection;

  -- 1. 全站預算
  v_budget := private.ai_budget_state(p_now);
  if v_budget ->> 'state' = 'exhausted' then
    perform private.ai_raise_alert(null, 'budget_100', 'budget_100:' || v_month,
      jsonb_build_object('spent_usd', v_budget -> 'spent_usd', 'budget_usd', v_budget -> 'budget_usd'), p_now);
    return jsonb_build_object('verdict', 'budget_exhausted', 'degraded', true);
  end if;

  -- 2. 合理使用上限：個人覆寫 → 方案的值
  select coalesce(e.plan, 'free'), e.fair_use_override into v_plan, v_override
    from (select 1) x left join public.entitlements e on e.user_id = p_user;
  v_daily_limit := coalesce((v_override ->> 'daily_usd')::numeric, (v_prot #>> array['fairUse', v_plan, 'dailyUsd'])::numeric);
  v_monthly_limit := coalesce((v_override ->> 'monthly_usd')::numeric, (v_prot #>> array['fairUse', v_plan, 'monthlyUsd'])::numeric);

  select coalesce(sum(r.cost_usd), 0) into v_daily from public.ai_usage_records r
    where r.user_id = p_user and r.created_at >= v_day_start and r.created_at < v_day_start + interval '1 day';
  if v_daily >= v_daily_limit then
    perform private.ai_raise_alert(p_user, 'fair_use_daily', 'fair_use_daily:' || p_user || ':' || to_char(v_day_start, 'YYYY-MM-DD'),
      jsonb_build_object('spent_usd', round(v_daily, 4), 'limit_usd', v_daily_limit), p_now);
    return jsonb_build_object('verdict', 'over_limit', 'degraded', false);
  end if;

  select coalesce((select m.total_usd from public.ai_spend_monthly m
    where m.month = v_month and m.scope = 'user' and m.user_id = p_user), 0) into v_monthly;
  if v_monthly >= v_monthly_limit then
    perform private.ai_raise_alert(p_user, 'fair_use_monthly', 'fair_use_monthly:' || p_user || ':' || v_month,
      jsonb_build_object('spent_usd', round(v_monthly, 4), 'limit_usd', v_monthly_limit), p_now);
    return jsonb_build_object('verdict', 'over_limit', 'degraded', false);
  end if;

  -- 3. 速率：條件式的 upsert。列鎖會讓平行請求排隊，每個請求只會看到最新的計數，不會多算或少算；
  --    超過上限的請求不增加計數（只記被擋的次數）。小時先、分鐘後；分鐘被擋時把小時的還回去。
  if not p_background then
    insert into public.ai_rate_counters as rc (user_id, bucket, window_start, count)
      values (p_user, 'hour', v_hour_start, 1)
      on conflict (user_id, bucket, window_start) do update set count = rc.count + 1
        where rc.count < (v_prot ->> 'perHour')::integer
      returning rc.count into v_count;
    if v_count is null then
      v_blocked := null;
    else
      v_count := null;
      insert into public.ai_rate_counters as rc (user_id, bucket, window_start, count)
        values (p_user, 'minute', v_minute_start, 1)
        on conflict (user_id, bucket, window_start) do update set count = rc.count + 1
          where rc.count < (v_prot ->> 'perMinute')::integer
        returning rc.count into v_count;
      if v_count is not null then
        return jsonb_build_object('verdict', 'ok', 'degraded', v_budget ->> 'state' = 'degraded');
      end if;
      update public.ai_rate_counters rc set count = rc.count - 1
        where rc.user_id = p_user and rc.bucket = 'hour' and rc.window_start = v_hour_start;
    end if;

    -- 被擋：記在小時那一列；一小時內被擋太多次才通知管理員（連點幾下不算）
    update public.ai_rate_counters rc set blocked = rc.blocked + 1
      where rc.user_id = p_user and rc.bucket = 'hour' and rc.window_start = v_hour_start
      returning rc.blocked into v_blocked;
    if v_blocked >= (v_prot #>> '{anomaly,rateBlockAlerts}')::integer then
      perform private.ai_raise_alert(p_user, 'rate_limited', 'rate_limited:' || p_user || ':' || to_char(v_hour_start at time zone 'utc', 'YYYY-MM-DD"T"HH24'),
        jsonb_build_object('blocked', v_blocked), p_now);
    end if;
    return jsonb_build_object('verdict', 'rate_limited', 'degraded', false);
  end if;

  return jsonb_build_object('verdict', 'ok', 'degraded', v_budget ->> 'state' = 'degraded');
end;
$$;

--
-- Name: ai_record_outcome(uuid, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.ai_record_outcome(p_user uuid, p_task text, p_outcome text) RETURNS void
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

--
-- Name: ai_record_usage(uuid, text, text, integer, integer, integer, integer, numeric, boolean, integer, text, integer, text, timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.ai_record_usage(p_user uuid, p_task text, p_model text, p_input_tokens integer, p_output_tokens integer, p_cache_read_tokens integer, p_cache_write_tokens integer, p_cost_usd numeric, p_ok boolean, p_latency_ms integer DEFAULT NULL::integer, p_input_hash text DEFAULT NULL::text, p_input_ratio integer DEFAULT NULL::integer, p_session_id text DEFAULT NULL::text, p_now timestamp with time zone DEFAULT now()) RETURNS void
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

--
-- Name: avatar_paths(uuid[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.avatar_paths(p_user_ids uuid[]) RETURNS TABLE(user_id uuid, thumb_path text)
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  select p.user_id, p.thumb_path
  from public.photos p
  where p.owner_type = 'avatar'
    and p.user_id = any ((coalesce(p_user_ids, '{}'))[1:100]);
$$;

--
-- Name: befriend_via_invite(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.befriend_via_invite(p_token text) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_uid uuid := (select auth.uid());
  v_invite public.invites;
begin
  if not private.is_active_user() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select * into v_invite from public.invites i
    where i.token = coalesce(p_token, '')
      and i.status = 'pending' and i.expires_at > now();
  if not found or v_invite.invited_by is null then
    return 'invalid';
  end if;
  return case when private.befriend_from_invite(v_invite.invited_by, v_uid) then 'befriended' else 'noop' end;
end;
$$;

--
-- Name: block_user(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.block_user(p_user_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
begin
  if p_user_id is null or p_user_id = v_user then
    raise exception 'cannot_block_self' using errcode = '22023';
  end if;
  if not exists (select 1 from auth.users u where u.id = p_user_id) then
    raise exception 'user_not_found' using errcode = 'P0002';
  end if;
  delete from public.friendships f
    where f.user_low_id = least(v_user, p_user_id) and f.user_high_id = greatest(v_user, p_user_id);
  delete from public.friend_preferences p
    where (p.user_id = v_user and p.friend_id = p_user_id)
       or (p.user_id = p_user_id and p.friend_id = v_user);
  delete from public.notifications n
    where n.type = 'friend_request'
      and ((n.user_id = v_user and n.actor_ids @> array[p_user_id])
        or (n.user_id = p_user_id and n.actor_ids @> array[v_user]));
  insert into public.blocks (user_id, blocked_user_id) values (v_user, p_user_id)
    on conflict (user_id, blocked_user_id) do nothing;
end;
$$;

--
-- Name: calendar_dataset_response(bigint); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.calendar_dataset_response(p_id bigint) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select jsonb_build_object('status', r.status_code, 'content', r.content, 'timed_out', r.timed_out, 'error', r.error_msg)
  from net._http_response r
  where r.id = p_id;
$$;

--
-- Name: can_import_google_avatar(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.can_import_google_avatar() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select (select auth.uid()) is not null
    and private.is_active_user()
    and not exists (
      select 1 from public.photos ph
      where ph.owner_type = 'avatar' and ph.user_id = (select auth.uid())
    )
    and exists (
      select 1 from public.user_profiles p
      where p.user_id = (select auth.uid()) and p.created_at > now() - interval '30 minutes'
    );
$$;

--
-- Name: claim_background_jobs(text, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.claim_background_jobs(p_kind text, p_limit integer DEFAULT 20) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_jobs jsonb;
begin
  update public.background_jobs
     set status = 'dead', last_error = 'stalled'
   where kind = p_kind and status = 'running' and locked_at < now() - interval '10 minutes' and attempts >= max_attempts;

  with picked as (
    select id from public.background_jobs
    where kind = p_kind
      and ((status = 'pending' and run_after <= now())
        or (status = 'running' and locked_at < now() - interval '10 minutes'))
    order by run_after, created_at
    limit greatest(1, least(p_limit, 50))
    for update skip locked
  ), claimed as (
    update public.background_jobs j
       set status = 'running', attempts = j.attempts + 1, locked_at = now()
      from picked
     where j.id = picked.id
    returning j.id, j.dedupe_key, j.payload, j.requested_by, j.attempts
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', id, 'key', dedupe_key, 'payload', payload, 'requested_by', requested_by, 'attempts', attempts)), '[]')
    into v_jobs from claimed;
  return v_jobs;
end;
$$;

--
-- Name: close_invite_card(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.close_invite_card() RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_uid uuid := private.require_active_user();
begin
  update public.user_settings s
     set invite_card = (s.invite_card - 'shownAt') || jsonb_build_object('closedAt', now())
   where s.user_id = v_uid and s.invite_card ? 'shownAt';
end;
$$;

--
-- Name: close_prompt_card(text, boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.close_prompt_card(p_kind text, p_done boolean DEFAULT false) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_uid uuid := private.require_active_user();
  v_card jsonb;
  v_count integer;
begin
  if p_kind is null or p_kind not in ('install', 'push') then
    raise exception 'invalid_kind';
  end if;
  select s.prompt_cards->p_kind into v_card from public.user_settings s where s.user_id = v_uid for update;
  if not found then
    return;
  end if;
  v_count := coalesce((v_card->>'appearances')::integer, 0);
  if p_done then
    v_count := 2;
  elsif coalesce(v_card ? 'shownAt', false) then
    null;
  elsif v_count = 0 then
    v_count := 1;
  else
    return;
  end if;
  update public.user_settings s
     set prompt_cards = s.prompt_cards || jsonb_build_object(p_kind, jsonb_build_object('appearances', v_count, 'closedAt', now()))
   where s.user_id = v_uid;
end;
$$;

--
-- Name: close_suggestion_card(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.close_suggestion_card() RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_uid uuid := private.require_active_user();
begin
  update public.user_settings s
     set suggestion_card = (s.suggestion_card - 'shownAt') || jsonb_build_object('closedAt', now())
   where s.user_id = v_uid and s.suggestion_card ? 'shownAt';
end;
$$;

--
-- Name: comment_hearts(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.comment_hearts(p_post_id uuid) RETURNS TABLE(comment_id uuid, count integer, mine boolean, by_host boolean)
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  select
    r.comment_id,
    count(*)::int,
    bool_or(r.user_id = (select auth.uid())),
    coalesce(bool_or(p.kind = 'cook' and r.user_id = h.user_id and c.user_id is distinct from h.user_id), false)
  from public.comment_reactions r
  join public.comments c on c.id = r.comment_id
  join public.posts p on p.id = c.post_id
  left join public.comments top on top.id = c.parent_comment_id
  cross join lateral (select case when c.parent_comment_id is null then p.author_id else top.user_id end as user_id) h
  where c.post_id = p_post_id
  group by r.comment_id;
$$;

--
-- Name: comment_reactors(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.comment_reactors(p_comment_id uuid) RETURNS TABLE(kind text, level text, person integer, user_id uuid, display_name text, created_at timestamp with time zone)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
begin
  if not private.can_view_comment(v_user, p_comment_id) then
    raise exception 'comment_not_found' using errcode = 'P0002';
  end if;

  return query
  select
    x.kind,
    x.level,
    (dense_rank() over (order by x.first_at, x.user_id))::integer,
    case when x.level <> 'anonymous' then x.user_id end,
    case when x.level <> 'anonymous' then i.display_name end,
    x.created_at
  from (
    select r.kind, r.user_id, r.created_at, private.identity_level(v_user, r.user_id) as level,
      min(r.created_at) over (partition by r.user_id) as first_at
    from public.comment_reactions r
    where r.comment_id = p_comment_id
      and not private.is_blocked(v_user, r.user_id)
  ) x
  left join public.user_identities i on i.user_id = x.user_id and x.level <> 'anonymous'
  order by x.created_at, x.kind, x.user_id;
end;
$$;

--
-- Name: complete_dish_review(uuid, jsonb, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.complete_dish_review(p_job uuid, p_items jsonb DEFAULT NULL::jsonb, p_model text DEFAULT NULL::text) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_job public.background_jobs;
  v_count integer := 0;
  v_batch integer;
begin
  select * into v_job from public.background_jobs j
    where j.id = p_job and j.kind = 'dish_review' and j.status = 'running' for update;
  if not found then
    raise exception 'job_not_running' using errcode = 'P0002';
  end if;

  if p_items is not null then
    perform private.assert_json_matches('items', '{
      "type": "array", "maxItems": 20, "items": {
        "type": "object", "additionalProperties": false,
        "required": ["key", "kind", "dish_id", "new_name", "reason", "issue", "issue_dish_id"],
        "properties": {
          "key": { "type": "string" },
          "kind": { "enum": ["alias", "new_dish", "too_broad", "not_dish"] },
          "dish_id": { "type": ["string", "null"] },
          "new_name": { "type": ["string", "null"] },
          "reason": { "type": "string" },
          "issue": { "enum": ["invalid", "taken", "conflict", "broad", null] },
          "issue_dish_id": { "type": ["string", "null"] }
        }
      }
    }', p_items);
    -- 讀取之後紀錄刪了、菜名不在匯總裡的就不存。
    -- 新菜名已經在字典裡（程式該擋下，這裡是最後一道）：記成 taken，不然會一直算成過期、每次重送
    insert into private.dish_name_suggestions as s (name_key, kind, dish_id, new_name, reason, issue, issue_dish_id, model)
      select u.name_key, i.kind, i.dish_id, i.new_name, i.reason,
             case when m.dish_id is not null then 'taken' else i.issue end,
             coalesce(m.dish_id, i.issue_dish_id), p_model
      from jsonb_to_recordset(p_items) as i(key text, kind text, dish_id text, new_name text, reason text, issue text, issue_dish_id text)
      join public.unmatched_dish_names u on u.name_key = i.key
      cross join lateral (select case when i.issue is distinct from 'taken' then private.match_dish(i.new_name) end as dish_id) m
      on conflict (name_key) do update
        set kind = excluded.kind, dish_id = excluded.dish_id, new_name = excluded.new_name, reason = excluded.reason,
            issue = excluded.issue, issue_dish_id = excluded.issue_dish_id, model = excluded.model, created_at = now();
    get diagnostics v_count = row_count;
  end if;

  update public.background_jobs set status = 'done', last_error = null, locked_at = null where id = p_job;

  v_batch := coalesce((v_job.payload ->> 'batch')::integer, 1);
  if v_count > 0 and v_batch < 10 and exists (select 1 from private.pending_dish_names()) then
    insert into public.background_jobs (kind, dedupe_key, payload)
      values ('dish_review', v_job.dedupe_key, jsonb_build_object('batch', v_batch + 1))
      on conflict (kind, dedupe_key) where status in ('pending', 'running') do nothing;
  end if;
  return v_count;
end;
$$;

--
-- Name: complete_google_signup(text, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.complete_google_signup(p_token text, p_display_name text DEFAULT NULL::text, p_timezone text DEFAULT 'Asia/Taipei'::text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_uid uuid := (select auth.uid());
  v_user auth.users;
  v_invite public.invites;
  v_name text;
begin
  if v_uid is null then
    raise exception 'unauthenticated' using errcode = '42501';
  end if;

  if exists (select 1 from public.user_profiles p where p.user_id = v_uid) then
    return;
  end if;

  select * into v_user from auth.users u where u.id = v_uid;
  if not found
     or coalesce(v_user.raw_app_meta_data -> 'providers', '[]'::jsonb) ? 'google' is not true
     or v_user.email_confirmed_at is null then
    raise exception 'not_google_user' using errcode = '42501';
  end if;

  select * into v_invite from public.invites i
    where i.token = coalesce(p_token, '')
      and i.status = 'pending' and i.expires_at > now()
    for update;
  if not found then
    raise exception 'invite_not_usable' using errcode = 'P0001';
  end if;

  update public.invites i
    set status = 'accepted', accepted_at = now(), accepted_user_id = v_uid, accepted_via = 'google',
        token = null, code_hash = null, code_expires_at = null
    where i.id = v_invite.id;

  -- 名字：App 傳的 → Google 的 full_name → name → 「我」（setup_new_user 會處理空白與預設）
  v_name := coalesce(
    nullif(btrim(p_display_name), ''),
    nullif(left(btrim(v_user.raw_user_meta_data ->> 'full_name'), 20), ''),
    nullif(left(btrim(v_user.raw_user_meta_data ->> 'name'), 20), ''),
    '我'
  );

  perform public.setup_new_user(v_uid, v_name, p_timezone);
  update public.user_profiles set invite_id = v_invite.id where user_id = v_uid;
  update public.entitlements set plan = v_invite.plan where user_id = v_uid;

  if v_invite.befriend_inviter
     and private.befriend_from_invite(v_invite.invited_by, v_uid) then
    perform private.create_welcome_post(v_uid, v_invite.invited_by);
  end if;
end;
$$;

--
-- Name: complete_organize_cook(uuid, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.complete_organize_cook(p_job uuid, p_result jsonb DEFAULT NULL::jsonb) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_job public.background_jobs;
  v_cook public.cooks;
  v_version public.versions;
  v_root uuid;
  v_dish text;
  v_ids uuid[];
  v_change jsonb;
  v_current_dish text;
begin
  select * into v_job from public.background_jobs j
    where j.id = p_job and j.kind = 'organize_cook' and j.status = 'running' for update;
  if not found then
    raise exception 'job_not_running' using errcode = 'P0002';
  end if;

  if p_result is not null then
    perform private.assert_json_matches('result', '{
      "type": "object", "required": ["text_hash", "compared_to_cook_ids", "changes", "model"], "additionalProperties": false,
      "properties": {
        "text_hash": { "type": "string" },
        "compared_to_cook_ids": { "type": "array", "maxItems": 3, "items": { "type": "string" } },
        "changes": { "type": "array", "maxItems": 8 },
        "ai_distance": { "enum": ["same", "tweak", "major", "remix", null] },
        "model": { "type": "string", "minLength": 1, "maxLength": 80 },
        "dish_id": { "type": ["string", "null"] },
        "suggested_name": { "type": "string", "minLength": 1, "maxLength": 10 }
      }
    }', p_result);
  end if;

  begin
    select * into v_cook from public.cooks c where c.id = (v_job.payload ->> 'cook_id')::uuid for update;
  exception when others then
    v_cook := null;
  end;

  if p_result is null or v_cook.id is null or v_cook.status <> 'published'
     or v_cook.deleted_at is not null or v_cook.purged_at is not null then
    update public.background_jobs set status = 'done', last_error = null, locked_at = null where id = p_job;
    return 'skipped';
  end if;

  if private.cook_text_hash(v_cook.title, v_cook.body) <> p_result ->> 'text_hash' then
    update public.background_jobs
       set status = 'pending', attempts = greatest(attempts - 1, 0), locked_at = null, run_after = now() + interval '5 minutes'
     where id = p_job;
    return 'requeued';
  end if;

  -- 字典 ID 都要真的存在（程式已經檢查過候選，這裡是最後一道）
  for v_change in select * from jsonb_array_elements(p_result -> 'changes') loop
    if (v_change ? 'ingredientId' and not exists (select 1 from public.dict_ingredients d where d.id = v_change ->> 'ingredientId'))
       or (v_change ? 'replacesIngredientId' and not exists (select 1 from public.dict_ingredients d where d.id = v_change ->> 'replacesIngredientId'))
       or (v_change ? 'techniqueId' and not exists (select 1 from public.dict_techniques d where d.id = v_change ->> 'techniqueId'))
       or (v_change ? 'equipmentTypeId' and not exists (select 1 from public.dict_equipment_types d where d.id = v_change ->> 'equipmentTypeId')) then
      raise exception 'invalid_dictionary_id' using errcode = '22023';
    end if;
  end loop;

  select coalesce(array_agg(e::uuid), '{}') into v_ids from jsonb_array_elements_text(p_result -> 'compared_to_cook_ids') e;

  insert into public.cook_diffs as d (cook_id, compared_to_cook_ids, data, ai_distance, model, computed_at, stale)
    values (v_cook.id, v_ids, jsonb_build_object('schemaVersion', 1, 'changes', p_result -> 'changes'),
            p_result ->> 'ai_distance', p_result ->> 'model', now(), false)
    on conflict (cook_id) do update
      set compared_to_cook_ids = excluded.compared_to_cook_ids, data = excluded.data, ai_distance = excluded.ai_distance,
          model = excluded.model, computed_at = excluded.computed_at, stale = false;

  v_dish := p_result ->> 'dish_id';
  -- AI 沒選候選、但給了通用菜名：再查一次字典，完全相同才採用。
  -- 只補還空著的版本；結尾對到的照舊保留（AI 回 null 不改 suffix）
  if v_dish is null and p_result ? 'suggested_name'
     and exists (select 1 from public.versions v where v.id = v_cook.version_id and v.dish_id is null) then
    v_dish := (select d.id from public.dishes d
      where d.id = private.match_dish(p_result ->> 'suggested_name') and not d.deprecated);
  end if;
  if v_dish is not null then
    if not exists (select 1 from public.dishes d where d.id = v_dish and not d.deprecated) then
      raise exception 'invalid_dictionary_id' using errcode = '22023';
    end if;
    select * into v_version from public.versions v where v.id = v_cook.version_id for update;
    -- 還是空的才寫；結尾對到的（suffix）AI 選了另一道時改掉。AI 回 null 時走不到這裡，保留 suffix
    if v_version.dish_id is null or (v_version.dish_matched_by = 'suffix' and v_version.dish_id <> v_dish) then
      v_root := coalesce(v_version.branched_from_version_id, v_version.id);
      update public.versions v set dish_id = v_dish, dish_matched_by = 'ai'
        where (v.dish_id is null or v.dish_matched_by = 'suffix')
          and (v.id = v_root or v.branched_from_version_id = v_root);
    end if;
  end if;

  -- 通用菜名只在版本還沒有一道菜時留著；這次沒給（認出來了、或程式檢查沒過）就拿掉上次的
  select v.dish_id into v_current_dish from public.versions v where v.id = v_cook.version_id;
  if v_current_dish is null and p_result ? 'suggested_name' then
    insert into private.version_suggested_names as s (version_id, name)
      values (v_cook.version_id, p_result ->> 'suggested_name')
      on conflict (version_id) do update set name = excluded.name;
  else
    delete from private.version_suggested_names s where s.version_id = v_cook.version_id;
  end if;

  -- 結尾對到一道菜，AI 卻沒選它、另外給了通用菜名：記下來給字典審查。這次同意了、或沒給名稱，就拿掉上次的
  select * into v_version from public.versions v where v.id = v_cook.version_id;
  if v_version.dish_matched_by = 'suffix' and p_result ->> 'dish_id' is null and p_result ? 'suggested_name'
     and private.match_dish(p_result ->> 'suggested_name') is distinct from v_version.dish_id then
    insert into private.version_dish_objections as o (version_id, dish_id, name)
      values (v_version.id, v_version.dish_id, p_result ->> 'suggested_name')
      on conflict (version_id) do update set dish_id = excluded.dish_id, name = excluded.name;
  else
    delete from private.version_dish_objections o where o.version_id = v_cook.version_id;
  end if;

  update public.background_jobs set status = 'done', last_error = null, locked_at = null where id = p_job;
  return 'done';
end;
$$;

--
-- Name: complete_seasonal_draft(uuid, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.complete_seasonal_draft(p_job uuid, p_title text DEFAULT NULL::text, p_body text DEFAULT NULL::text) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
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
  else
    v_body := private.seasonal_greeting(v_month) || v_body;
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

--
-- Name: complete_seasonal_links(uuid, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.complete_seasonal_links(p_job uuid, p_links jsonb) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
declare
  v_payload jsonb;
  v_year integer;
  v_month integer;
  v_item text;
  v_count integer := 0;
begin
  select j.payload into v_payload from public.background_jobs j
    where j.id = p_job and j.kind = 'seasonal_links' and j.status = 'running' for update;
  if not found then
    raise exception 'job_not_running' using errcode = 'P0002';
  end if;
  v_year := (v_payload ->> 'year')::integer;
  v_month := (v_payload ->> 'month')::integer;
  v_item := v_payload ->> 'item';

  if not exists (
    select 1 from public.seasonal_links l where l.year = v_year and l.month = v_month and l.item_name = v_item) then
    insert into public.seasonal_links (year, month, item_name, url, title, source, published_month, position)
    select v_year, v_month, v_item, r.url, r.title, r.source, r.published_month, r.n
    from (
      select u.*, row_number() over (order by u.ord) as n
      from (
        select distinct on (x.link ->> 'url')
          x.link ->> 'url' as url,
          left(btrim(x.link ->> 'title'), 200) as title,
          private.seasonal_link_source(x.link ->> 'url') as source,
          case when x.link ->> 'published_month' ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then x.link ->> 'published_month' end as published_month,
          x.ord
        from jsonb_array_elements(coalesce(p_links, '[]'::jsonb)) with ordinality as x(link, ord)
        order by x.link ->> 'url', x.ord
      ) u
      where u.source is not null and u.title <> '' and char_length(u.url) <= 1000
        and not exists (select 1 from public.seasonal_links h where h.url = u.url and h.hidden_at is not null)
    ) r
    where r.n <= 3;
    get diagnostics v_count = row_count;
  end if;
  update public.background_jobs set status = 'done', last_error = null, locked_at = null where id = p_job;
  return v_count;
end;
$_$;

--
-- Name: cook_also_cooked_list(uuid, date, uuid, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cook_also_cooked_list(p_cook_id uuid, p_before_on date DEFAULT NULL::date, p_before_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 20) RETURNS TABLE(who text, user_id uuid, display_name text, entry_kind text, entry_id uuid, title text, on_date date, thumb_path text, has_more boolean)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
  v_limit integer := least(greatest(coalesce(p_limit, 20), 1), 50);
begin
  if (p_before_on is null) <> (p_before_id is null) then
    raise exception 'invalid_cursor' using errcode = '22023';
  end if;
  if not private.can_view_cook(v_user, p_cook_id) then
    return;
  end if;
  return query
  with u as (
    select 'friend'::text as who, e.friend_id as uid, 'cook'::text as kind, e.entry_id as eid, e.on_date as d
    from private.cook_friend_entries(v_user, array[p_cook_id]) e
    union
    select 'you', null::uuid, m.entry_kind, m.entry_id, m.on_date
    from private.cook_my_entries(v_user, array[p_cook_id]) m
  ),
  page as (
    select u.*, (row_number() over (order by u.d desc, u.eid desc)) > v_limit as is_extra
    from u
    where p_before_on is null or (u.d, u.eid) < (p_before_on, p_before_id)
    order by u.d desc, u.eid desc
    limit v_limit + 1
  )
  select
    p.who,
    p.uid,
    (select i.display_name from public.user_identities i where i.user_id = p.uid),
    p.kind,
    p.eid,
    case when p.kind = 'cook'
      then (select c.title from public.cooks c where c.id = p.eid)
      else (select w.title from public.wishes w where w.id = p.eid)
    end,
    p.d,
    case when p.kind = 'cook' then (
      select ph.thumb_path from public.photos ph
      where ph.owner_type = 'cook' and ph.owner_id = p.eid
      order by ph.sort_order limit 1
    ) end,
    exists (select 1 from page x where x.is_extra)
  from page p
  where not p.is_extra
  order by p.d desc, p.eid desc;
end;
$$;

--
-- Name: cook_my_cooked(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cook_my_cooked(p_cook_id uuid) RETURNS TABLE(relation text, last_kind text, last_id uuid, last_on date, multiple boolean)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
begin
  if not private.can_view_cook(v_user, p_cook_id) then
    return;
  end if;
  return query
  select m.relation, m.last_kind, m.last_id, m.last_on, m.multiple
  from private.cook_my_cooked(v_user, array[p_cook_id]) m;
end;
$$;

--
-- Name: cook_my_cooked_list(uuid, date, uuid, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cook_my_cooked_list(p_cook_id uuid, p_before_on date DEFAULT NULL::date, p_before_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 20) RETURNS TABLE(entry_kind text, entry_id uuid, title text, on_date date, thumb_path text, has_more boolean)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
  v_limit integer := least(greatest(coalesce(p_limit, 20), 1), 50);
begin
  if (p_before_on is null) <> (p_before_id is null) then
    raise exception 'invalid_cursor' using errcode = '22023';
  end if;
  if not private.can_view_cook(v_user, p_cook_id) then
    return;
  end if;
  return query
  with u as (
    select distinct e.entry_kind, e.entry_id, e.on_date
    from private.cook_my_entries(v_user, array[p_cook_id]) e
    where p_before_on is null or (e.on_date, e.entry_id) < (p_before_on, p_before_id)
  ),
  page as (
    select u.*, (row_number() over (order by u.on_date desc, u.entry_id desc)) > v_limit as is_extra
    from u
    order by u.on_date desc, u.entry_id desc
    limit v_limit + 1
  )
  select
    p.entry_kind,
    p.entry_id,
    case when p.entry_kind = 'cook'
      then (select c.title from public.cooks c where c.id = p.entry_id)
      else (select w.title from public.wishes w where w.id = p.entry_id)
    end,
    p.on_date,
    case when p.entry_kind = 'cook' then (
      select ph.thumb_path from public.photos ph
      where ph.owner_type = 'cook' and ph.owner_id = p.entry_id
      order by ph.sort_order limit 1
    ) end,
    exists (select 1 from page x where x.is_extra)
  from page p
  where not p.is_extra
  order by p.on_date desc, p.entry_id desc;
end;
$$;

--
-- Name: cook_my_wish(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cook_my_wish(p_cook_id uuid) RETURNS TABLE(wish_id uuid, relation text, added_at timestamp with time zone)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
begin
  if not private.can_view_cook(v_user, p_cook_id) then
    return;
  end if;
  return query
  select m.wish_id, m.relation, m.added_at
  from private.cook_my_wish(v_user, array[p_cook_id]) m;
end;
$$;

--
-- Name: cook_page_extras(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cook_page_extras(p_cook_id uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE
    SET search_path TO ''
    AS $$
declare
  v_cook record;
  v_origin jsonb;
begin
  select c.user_id, c.version_id into v_cook from public.cooks c where c.id = p_cook_id;
  if not found then
    return null;
  end if;

  -- 接著、收下的來源：第一個 continue／adopt。來源那一筆、作者的暱稱都照 RLS，看不到就是空的
  select jsonb_build_object(
           'kind', s.kind,
           'source_cook_id', s.source_cook_id,
           'visible', oc.id is not null and oi.user_id is not null,
           'title', oc.title,
           'author_id', oc.user_id,
           'author_name', oi.display_name)
    into v_origin
    from public.cook_sources s
    left join public.cooks oc on oc.id = s.source_cook_id
    left join public.user_identities oi on oi.user_id = oc.user_id
    where s.cook_id = p_cook_id and s.kind in ('continue', 'adopt') and s.source_cook_id is not null
    order by s.created_at, s.id
    limit 1;

  return jsonb_build_object(
    'author_id', v_cook.user_id,
    'version_id', v_cook.version_id,
    'author_name', (select i.display_name from public.user_identities i where i.user_id = v_cook.user_id),
    'sources', coalesce((
      select jsonb_agg(to_jsonb(s) || jsonb_build_object('ancestors', to_jsonb(a)) order by s.created_at, s.id)
      from public.cook_sources s
      left join public.ancestors a on a.id = s.ancestor_id
      where s.cook_id = p_cook_id
    ), '[]'::jsonb),
    'origin', v_origin,
    'uses', coalesce((
      select jsonb_agg(to_jsonb(u) - 'ordinality' order by u.ordinality)
      from public.cook_uses(p_cook_id) with ordinality as u
    ), '[]'::jsonb),
    'history', case when v_cook.version_id is null then '[]'::jsonb else coalesce((
      select jsonb_agg(to_jsonb(h) - 'ordinality' order by h.ordinality)
      from public.version_history(v_cook.version_id) with ordinality as h
    ), '[]'::jsonb) end,
    'my_wish', (select to_jsonb(m) from public.cook_my_wish(p_cook_id) m limit 1),
    'my_cooked', (select to_jsonb(m) from public.cook_my_cooked(p_cook_id) m limit 1)
  );
end;
$$;

--
-- Name: cook_uses(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cook_uses(p_cook_id uuid) RETURNS TABLE(direction text, source_id uuid, cook_id uuid, title text, subtitle text, cooked_on date, thumb_path text, is_deleted boolean, author_id uuid)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select r.direction, r.source_id, r.cook_id, r.title, r.subtitle, r.cooked_on, r.thumb_path, r.is_deleted, r.author_id from (
    select 'uses'::text as direction, s.id as source_id, u.id as cook_id,
           case when d.dead then null else u.title end as title,
           case when d.dead then null else u.subtitle end as subtitle,
           case when d.dead then null else u.cooked_on end as cooked_on,
           ph.thumb_path, d.dead as is_deleted,
           case when d.dead then null else u.user_id end as author_id,
           s.created_at as ord1, null::date as ord2, null::timestamptz as ord3, s.id as ord4
    from public.cook_sources s
    left join public.cooks u on u.id = s.source_cook_id
    cross join lateral (
      select (u.id is null or u.deleted_at is not null or u.purged_at is not null or u.status <> 'published') as dead
    ) d
    left join lateral (
      select p.thumb_path from public.photos p
      where p.owner_type = 'cook' and p.owner_id = u.id and not d.dead order by p.sort_order limit 1
    ) ph on true
    where s.cook_id = p_cook_id and s.kind = 'uses'
      and private.can_view_cook((select auth.uid()), p_cook_id)
      and (d.dead or private.can_view_cook((select auth.uid()), u.id))
    union all
    select * from (
      select 'used_in'::text, s.id, c.id, c.title, c.subtitle, c.cooked_on, ph.thumb_path, false, c.user_id,
             null::timestamptz, c.cooked_on, c.published_at, c.id
      from public.cook_sources s
      join public.cooks c on c.id = s.cook_id
      left join lateral (
        select p.thumb_path from public.photos p
        where p.owner_type = 'cook' and p.owner_id = c.id order by p.sort_order limit 1
      ) ph on true
      where s.source_cook_id = p_cook_id and s.kind = 'uses'
        and c.status = 'published' and c.deleted_at is null and c.purged_at is null
        and private.can_view_cook((select auth.uid()), p_cook_id)
        and private.can_view_cook((select auth.uid()), c.id)
      order by c.cooked_on desc, c.published_at desc, c.id desc
      limit 100
    ) used_in
  ) r
  order by (r.direction = 'used_in'), r.ord1, r.ord2 desc, r.ord3 desc, r.ord4;
$$;

--
-- Name: create_invite(uuid, text, text, boolean, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.create_invite(p_id uuid, p_note text DEFAULT NULL::text, p_plan text DEFAULT 'free'::text, p_befriend_inviter boolean DEFAULT true, p_invited_by uuid DEFAULT NULL::uuid) RETURNS TABLE(invite_id uuid, token text, expires_at timestamp with time zone)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_caller uuid := (select auth.uid());
  v_user_path boolean := v_caller is not null;
  v_token text;
  v_expires timestamptz := now() + interval '14 days';
begin
  if v_user_path then
    if not private.is_active_user() then
      raise exception 'forbidden' using errcode = '42501';
    end if;
    -- 同一個人同時產生時排隊，免得超過名額
    perform 1 from public.user_profiles p where p.user_id = v_caller for update;
    if private.invite_quota_used(v_caller) >= (select c.invite_quota from public.app_config c) then
      raise exception 'invite_quota_used' using errcode = 'P0001';
    end if;
  elsif p_plan not in ('free', 'plus') then
    raise exception 'invalid_invite_input' using errcode = '22023';
  end if;

  perform private.assert_invite_capacity();

  v_token := private.new_invite_token();
  insert into public.invites (id, note, plan, token, invited_by, counts_toward_quota, befriend_inviter, expires_at)
    values (
      p_id,
      case when v_user_path then null else nullif(btrim(p_note), '') end,
      case when v_user_path then 'free' else p_plan end,
      v_token,
      coalesce(v_caller, p_invited_by),
      v_user_path,
      case when v_user_path then true else coalesce(p_befriend_inviter, true) end,
      v_expires
    );
  return query select p_id, v_token, v_expires;
end;
$$;

--
-- Name: wish_collections; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.wish_collections (
    id uuid NOT NULL,
    user_id uuid NOT NULL,
    name text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    CONSTRAINT wish_collections_id_check CHECK (private.is_uuid_v7(id)),
    CONSTRAINT wish_collections_name_check CHECK (((name <> ''::text) AND (name = btrim(name))))
);

--
-- Name: create_wish_collection(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.create_wish_collection(p_id uuid, p_name text) RETURNS public.wish_collections
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
  v_row public.wish_collections;
  v_name text := private.clean_wish_collection_name(p_name);
begin
  select * into v_row from public.wish_collections c where c.id = p_id;
  if found then
    if v_row.user_id <> v_user then
      raise exception 'wish_collection_id_taken' using errcode = '23505';
    end if;
    return v_row;
  end if;
  begin
    insert into public.wish_collections (id, user_id, name) values (p_id, v_user, v_name)
      returning * into v_row;
  exception when unique_violation then
    raise exception 'collection_name_taken' using errcode = '23505';
  end;
  return v_row;
end;
$$;

--
-- Name: delete_comment(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.delete_comment(p_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
  v_row public.comments;
  v_author uuid;
begin
  select * into v_row from public.comments c where c.id = p_id for update;
  if not found or not private.can_view_post(v_user, v_row.post_id) then
    raise exception 'comment_not_found' using errcode = 'P0002';
  end if;
  select p.author_id into v_author from public.posts p where p.id = v_row.post_id;
  if v_row.user_id is distinct from v_user and v_author is distinct from v_user then
    raise exception 'comment_forbidden' using errcode = '42501';
  end if;
  if v_row.deleted_at is not null then
    return;
  end if;
  update public.comments c set
    deleted_at = now(),
    deleted_by = case when v_row.user_id = v_user then 'commenter' else 'post_author' end
  where c.id = p_id;
end;
$$;

--
-- Name: delete_cook(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.delete_cook(p_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
  v_cook public.cooks;
begin
  select * into v_cook from public.cooks c where c.id = p_id and c.user_id = v_user for update;
  if not found then
    raise exception 'cook_not_found' using errcode = 'P0002';
  end if;
  if v_cook.status = 'draft' then
    delete from public.cooks c where c.id = p_id;
    if v_cook.version_id is not null then
      perform private.drop_version_if_empty(v_cook.version_id);
    end if;
  else
    update public.cooks c set deleted_at = coalesce(c.deleted_at, now()) where c.id = p_id;
  end if;
end;
$$;

--
-- Name: delete_wish(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.delete_wish(p_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
begin
  update public.wishes w set deleted_at = coalesce(w.deleted_at, now()) where w.id = p_id and w.user_id = v_user;
  if not found then
    raise exception 'wish_not_found' using errcode = 'P0002';
  end if;
end;
$$;

--
-- Name: delete_wish_collection(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.delete_wish_collection(p_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
begin
  update public.wish_collections c set deleted_at = coalesce(c.deleted_at, now())
    where c.id = p_id and c.user_id = v_user;
  if not found then
    raise exception 'collection_not_found' using errcode = 'P0002';
  end if;
end;
$$;

--
-- Name: deletion_retention_days(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.deletion_retention_days() RETURNS integer
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select a.soft_delete_retention_days from public.app_config a;
$$;

--
-- Name: discard_draft(uuid, timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.discard_draft(p_id uuid, p_expected_updated_at timestamp with time zone DEFAULT NULL::timestamp with time zone) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
  v_cook public.cooks;
begin
  -- 鎖住這一列：和另一台裝置的發佈（publish_cook 也鎖同一列）排隊，檢查完到刪除之間不會被改
  select * into v_cook from public.cooks c where c.id = p_id and c.user_id = v_user for update;
  if not found then
    raise exception 'cook_not_found' using errcode = 'P0002';
  end if;
  if v_cook.status <> 'draft' then
    raise exception 'cook_not_draft' using errcode = '23514';
  end if;
  if p_expected_updated_at is not null and v_cook.updated_at <> p_expected_updated_at then
    raise exception 'cook_conflict' using errcode = 'P0001';
  end if;
  delete from public.cooks c where c.id = p_id;
  if v_cook.version_id is not null then
    perform private.drop_version_if_empty(v_cook.version_id);
  end if;
end;
$$;

--
-- Name: dish_name_in_text(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.dish_name_in_text(p_text text) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  with t as (
    select private.normalize_term(coalesce(p_text, '')) as text
  )
  select d.name
  from public.dishes d
  cross join t
  cross join lateral unnest(d.match_terms) m
  where t.text <> '' and m <> '' and not d.deprecated and strpos(t.text, m) > 0
  order by length(m) desc, length(d.name), d.id
  limit 1;
$$;

--
-- Name: dish_review_context(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.dish_review_context(p_job uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if not exists (select 1 from public.background_jobs j where j.id = p_job and j.kind = 'dish_review' and j.status = 'running') then
    raise exception 'job_not_running' using errcode = 'P0002';
  end if;
  return jsonb_build_object(
    'ai_enabled', (select c.ai_enabled from public.app_config c),
    'names', coalesce((
      select jsonb_agg(jsonb_build_object('key', p.name_key, 'name', p.name, 'candidates', coalesce((
          select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'aliases', to_jsonb(d.aliases[1:5])) order by c.ord)
          from private.dish_candidates(p.name, null, 8) c join public.dishes d on d.id = c.id
        ), '[]'::jsonb)) order by p.name_key)
      from (select n.name_key, n.name from private.pending_dish_names() n order by n.name_key limit 100) p
    ), '[]'::jsonb),
    'dictionary', (
      select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'terms', to_jsonb(d.match_terms)) order by d.id), '[]'::jsonb)
      from public.dishes d where not d.deprecated));
end;
$$;

--
-- Name: dismiss_friend_suggestion(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.dismiss_friend_suggestion(p_user_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
begin
  if p_user_id is null or p_user_id = v_user
     or not exists (select 1 from auth.users u where u.id = p_user_id) then
    return;
  end if;
  insert into public.friend_suggestion_dismissals (user_id, dismissed_user_id)
    values (v_user, p_user_id)
    on conflict (user_id, dismissed_user_id) do nothing;
end;
$$;

--
-- Name: dismiss_join_request(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.dismiss_join_request(p_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
begin
  update public.join_requests r set status = 'dismissed'
    where r.id = p_id and r.owner_user_id = v_user and r.status in ('pending', 'dismissed');
  if not found then
    raise exception 'join_request_not_found' using errcode = 'P0002';
  end if;
end;
$$;

--
-- Name: draft_expiry(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.draft_expiry() RETURNS TABLE(draft_retention_days integer, draft_expiry_not_before timestamp with time zone)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select a.draft_retention_days, a.draft_expiry_not_before from public.app_config a;
$$;

--
-- Name: share_links; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.share_links (
    id uuid DEFAULT private.uuid_v7() NOT NULL,
    user_id uuid NOT NULL,
    cook_id uuid NOT NULL,
    token text DEFAULT translate(rtrim(encode(extensions.gen_random_bytes(16), 'base64'::text), '='::text), '+/'::text, '-_'::text) NOT NULL,
    og_image_id uuid,
    revoked_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT share_links_id_check CHECK (private.is_uuid_v7(id)),
    CONSTRAINT share_links_og_image_id_check CHECK (private.is_uuid_v7(og_image_id)),
    CONSTRAINT share_links_token_check CHECK ((token ~ '^[A-Za-z0-9_-]{22}$'::text))
);

--
-- Name: enable_public_share(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.enable_public_share(p_cook_id uuid) RETURNS public.share_links
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
  v_cook public.cooks;
  v_link public.share_links;
begin
  -- 鎖住紀錄：同時按兩次只會有一條；同時改成只有自己時也不會留下有效的連結
  select * into v_cook from public.cooks c where c.id = p_cook_id and c.user_id = v_user for update;
  if not found then
    raise exception 'cook_not_found' using errcode = 'P0002';
  end if;
  if v_cook.status <> 'published' or v_cook.visibility <> 'friends'
     or v_cook.deleted_at is not null or v_cook.purged_at is not null then
    raise exception 'cook_not_shareable' using errcode = '23514';
  end if;

  select * into v_link from public.share_links s where s.cook_id = p_cook_id and s.revoked_at is null;
  if not found then
    insert into public.share_links (user_id, cook_id) values (v_user, p_cook_id) returning * into v_link;
  end if;
  return v_link;
end;
$$;

--
-- Name: fail_background_job(uuid, text, boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.fail_background_job(p_id uuid, p_code text, p_retry boolean DEFAULT true) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO ''
    AS $$
  update public.background_jobs
     set status = case when p_retry and attempts < max_attempts then 'pending' else 'dead' end,
         run_after = now() + make_interval(mins => power(2, attempts)::integer),
         locked_at = null,
         last_error = left(p_code, 40)
   where id = p_id and status = 'running';
$$;

--
-- Name: feed_page(timestamp with time zone, uuid, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.feed_page(p_before_published_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 20) RETURNS TABLE(post_id uuid, kind text, author_id uuid, author_name text, published_at timestamp with time zone, has_more boolean, cook jsonb, wish jsonb, member_joined jsonb, avatars jsonb, seasonal jsonb)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
  v_limit integer := least(greatest(coalesce(p_limit, 20), 1), 50);
  v_order text := coalesce((select s.feed_order from public.user_settings s where s.user_id = v_user), 'time');
begin
  if (p_before_published_at is null) <> (p_before_id is null) then
    raise exception 'invalid_cursor' using errcode = '22023';
  end if;

  return query
  -- 候選條件和紅點（feed_status）共用 private.feed_candidates。排序留在這一層：
  -- 下面的 visible 才知道候選已經排好，湊滿一頁就停
  with cand as materialized (
    select c.id, c.kind, c.author_id, c.published_at, c.dish_id
    from private.feed_candidates(v_user, p_before_published_at, p_before_id) c
    order by c.published_at desc, c.id desc
  ),
  visible as materialized (
    select c.*
    from cand c
    where private.can_view_post(v_user, c.id)
    order by c.published_at desc, c.id desc
    limit v_limit + 1
  ),
  page as materialized (
    select v.*, (row_number() over (order by v.published_at desc, v.id desc)) > v_limit as is_extra
    from visible v
  ),
  -- 這一頁的想做：也想做、做過的人數與名字，一次算完
  wsoc as materialized (
    select s.* from private.wish_social(
      v_user,
      (select coalesce(array_agg(pg.id), '{}') from page pg where pg.kind = 'wish' and not pg.is_extra)
    ) s
  ),
  -- 這一頁朋友的紀錄：我有沒有對得到的想做（02 C〈紀錄上的「你也想做」〉）
  mwish as materialized (
    select m.* from private.cook_my_wish(
      v_user,
      (select coalesce(array_agg(pg.id), '{}') from page pg where pg.kind = 'cook' and not pg.is_extra)
    ) m
  ),
  -- 這一頁朋友的紀錄：我有沒有做過同一道菜（02 C〈紀錄上的「你也做過這道」〉）
  mcooked as materialized (
    select m.* from private.cook_my_cooked(
      v_user,
      (select coalesce(array_agg(pg.id), '{}') from page pg where pg.kind = 'cook' and not pg.is_extra)
    ) m
  ),
  -- 這一頁朋友的紀錄：看得到的好友也做過同一道菜（02 C〈紀錄上的「你也做過這道」〉）
  fcooked as materialized (
    select m.* from private.cook_friend_cooked(
      v_user,
      (select coalesce(array_agg(pg.id), '{}') from page pg where pg.kind = 'cook' and not pg.is_extra)
    ) m
  ),
  -- 這一頁每張卡片會出現的人（作者、也做過的朋友、也想做與做過的人）的大頭貼路徑，整頁一次查完
  ids as materialized (
    select pg.id as post_id,
      array_remove(
        array[pg.author_id]
        || coalesce((select f.user_ids from fcooked f where f.cook_id = pg.id), '{}')
        || coalesce((select s.also_user_ids from wsoc s where s.wish_id = pg.id), '{}')
        || coalesce((select s.cooked_user_ids from wsoc s where s.wish_id = pg.id), '{}'),
        null
      ) as uids
    from page pg
    where not pg.is_extra
  ),
  pm as materialized (
    select private.avatar_map(coalesce((select array_agg(distinct u) from ids, unnest(ids.uids) u), '{}')) as m
  ),
  -- 和我有關：同一道菜（我做過或想做）、參考了同一個祖先
  my_dishes as (
    select vv.dish_id from public.versions vv where vv.user_id = v_user and vv.dish_id is not null
    union
    select w.dish_id from public.wishes w where w.user_id = v_user and w.deleted_at is null and w.dish_id is not null
  ),
  my_ancestors as (
    select cs.ancestor_id
    from public.cook_sources cs join public.cooks c on c.id = cs.cook_id
    where c.user_id = v_user and cs.ancestor_id is not null and c.deleted_at is null
    union
    select w.ancestor_id from public.wishes w where w.user_id = v_user and w.deleted_at is null and w.ancestor_id is not null
  ),
  ranked as (
    select
      pg.id, pg.kind, pg.author_id, pg.published_at, pg.is_extra,
      -- 照時間：下面三個排序鍵都是固定值，只剩 published_at desc, id desc
      case when v_order = 'related' then (pg.published_at at time zone 'Asia/Taipei')::date end as day,
      -- 同一個人同一天連發：第三筆起往下排
      v_order = 'related' and (row_number() over (
        partition by pg.author_id, (pg.published_at at time zone 'Asia/Taipei')::date
        order by pg.published_at, pg.id
      )) > 2 as demoted,
      v_order = 'related' and pg.author_id is distinct from v_user and (
        -- 作者發佈時請我來看的紀錄
        (pg.kind = 'cook' and exists (
          select 1 from public.cook_look_invites li
          where li.cook_id = pg.id and li.invitee_id = v_user and li.notified_at is not null
        ))
        or pg.dish_id in (select md.dish_id from my_dishes md)
        or exists (
          select 1 from public.cook_sources cs
          where pg.kind = 'cook' and cs.cook_id = pg.id and cs.ancestor_id in (select ma.ancestor_id from my_ancestors ma)
        )
        or exists (
          select 1 from public.wishes w
          where pg.kind = 'wish' and w.id = pg.id and w.ancestor_id in (select ma.ancestor_id from my_ancestors ma)
        )
      ) as related
    from page pg
    where not pg.is_extra
  )
  select
    r.id,
    r.kind,
    r.author_id,
    i.display_name,
    r.published_at,
    exists (select 1 from page x where x.is_extra),
    case when r.kind = 'cook' then (
      select jsonb_build_object(
        'title', c.title,
        'subtitle', c.subtitle,
        'body', c.body,
        'cooked_on', c.cooked_on,
        'visibility', c.visibility,
        -- 只有被請、而且有送出通知的人看得到「請你來看」
        'invited_me', exists (
          select 1 from public.cook_look_invites li
          where li.cook_id = c.id and li.invitee_id = v_user and li.notified_at is not null
        ),
        -- 朋友的第一次分享：他最早一筆朋友看得到、還在的料理紀錄。自己的、不是好友的不標。
        -- 讀取時算（走 posts_author_feed）：第一篇刪掉或改成只有自己看時，標示移到下一篇
        'first_share', c.visibility = 'friends'
          and c.user_id <> v_user
          and private.is_friend(v_user, c.user_id)
          and not exists (
            select 1 from public.posts fp
            where fp.author_id = c.user_id and fp.kind = 'cook' and fp.visibility = 'friends' and fp.deleted_at is null
              and (fp.published_at, fp.id) < (r.published_at, r.id)
          ),
        'from_wish', c.wish_id is not null and (
          c.user_id = v_user
          or exists (
            select 1 from public.posts wp
            where wp.id = c.wish_id and wp.kind = 'wish' and wp.deleted_at is null and private.can_view_post(v_user, wp.id)
          )
        ),
        -- 「小明 做了他想做的 薑母鴨」的菜名：想做那一筆的菜名，條件和 from_wish 相同
        'from_wish_title', case when c.wish_id is not null and (
          c.user_id = v_user
          or exists (
            select 1 from public.posts wp
            where wp.id = c.wish_id and wp.kind = 'wish' and wp.deleted_at is null and private.can_view_post(v_user, wp.id)
          )
        ) then (select fw.title from public.wishes fw where fw.id = c.wish_id) end,
        -- 「小明 接著做了 阿美的紅燒肉」：看得到來源那一筆、而且認得出作者才給
        'continued', (
          select jsonb_build_object('cook_id', sc.id, 'author_id', sc.user_id, 'author_name', si.display_name, 'title', sc.title)
          from public.cook_sources s
          join public.cooks sc on sc.id = s.source_cook_id
          join public.user_identities si on si.user_id = sc.user_id
          where s.cook_id = c.id and s.kind = 'continue' and sc.user_id <> c.user_id
            and private.can_view_cook(v_user, sc.id)
            and private.identity_level(v_user, sc.user_id) <> 'anonymous'
        ),
        -- 我有沒有對得到的想做（自己的紀錄、沒對到都是 null）
        'my_wish', (
          select jsonb_build_object('wish_id', m.wish_id, 'relation', m.relation, 'added_at', m.added_at)
          from mwish m where m.cook_id = c.id
        ),
        -- 我有沒有做過同一道菜（自己的紀錄、沒對到都是 null）
        'my_cooked', (
          select jsonb_build_object(
            'relation', m.relation, 'last_kind', m.last_kind, 'last_id', m.last_id, 'last_on', m.last_on, 'multiple', m.multiple
          )
          from mcooked m where m.cook_id = c.id
        ),
        -- 好友也做過同一道菜：人數、最近兩位的名字、最多三位的 user_id（沒有就是 null）
        'friends_cooked', (
          select jsonb_build_object('count', f.friend_count, 'names', to_jsonb(coalesce(f.names, '{}')), 'user_ids', to_jsonb(coalesce(f.user_ids, '{}')))
          from fcooked f where f.cook_id = c.id
        ),
        'photos', coalesce((
          select jsonb_agg(jsonb_build_object('thumb_path', ph.thumb_path, 'feed_path', ph.feed_path, 'width', ph.width, 'height', ph.height) order by ph.sort_order)
          from public.photos ph where ph.owner_type = 'cook' and ph.owner_id = c.id
        ), '[]'::jsonb)
      )
      from public.cooks c where c.id = r.id
    ) end,
    -- 想做：菜名、動態的話、祖先、做出來的紀錄（看得到才給）。備註不給
    case when r.kind = 'wish' then (
      select jsonb_build_object(
        'title', w.title,
        'share_text', w.share_text,
        'ancestor', case when a.id is null then null else to_jsonb(a) end,
        'cooked_cook_id', case when private.can_view_cook(v_user, w.cooked_cook_id) then w.cooked_cook_id end,
        'cooked_title', case when private.can_view_cook(v_user, w.cooked_cook_id) then ck.title end,
        'source_cook_id', case when private.can_view_cook(v_user, w.source_cook_id) then w.source_cook_id end,
        'also_count', coalesce(ws.also_count, 0),
        'also_name', ws.also_name,
        'also_user_ids', to_jsonb(coalesce(ws.also_user_ids, '{}')),
        'cooked_count', coalesce(ws.cooked_count, 0),
        'cooked_name', ws.cooked_name,
        'cooked_user_ids', to_jsonb(coalesce(ws.cooked_user_ids, '{}')),
        'already_mine', coalesce(ws.already_mine, false),
        'also_names', to_jsonb(coalesce(ws.also_names, '{}')),
        'cooked_names', to_jsonb(coalesce(ws.cooked_names, '{}')),
        'you_also', coalesce(ws.you_also, false),
        'you_cooked', coalesce(ws.you_cooked, false)
      ) || private.wish_origin(v_user, w.id)
      from public.wishes w
      left join public.ancestors a on a.id = w.ancestor_id
      left join public.cooks ck on ck.id = w.cooked_cook_id
      where w.id = r.id
    ) end,
    -- 歡迎卡片：邀請者，以及看的人和新朋友的關係（還不是好友時卡片上多一個「加好友」）
    case when r.kind = 'member_joined' then (
      select jsonb_build_object(
        'inviter_id', mp.venue_user_id,
        'inviter_name', ii.display_name,
        'relation', private.welcome_relation(v_user, r.author_id)
      )
      from public.posts mp
      left join public.user_identities ii on ii.user_id = mp.venue_user_id
      where mp.id = r.id
    ) end,
    -- 這張卡片上的人的大頭貼路徑：user_id → 路徑（沒有大頭貼或看不到是 null）
    (select coalesce(jsonb_object_agg(u::text, pm.m -> (u::text)), '{}'::jsonb) from unnest(ai.uids) u),
    case when r.kind = 'seasonal' then (
      select jsonb_build_object('year', sc.year, 'month', sc.month, 'title', sc.title, 'body', sc.body)
      from public.seasonal_cards sc where sc.id = r.id and sc.status = 'published'
    ) end
  from ranked r
  cross join pm
  left join ids ai on ai.post_id = r.id
  left join public.user_identities i on i.user_id = r.author_id
  left join wsoc ws on ws.wish_id = r.id
  order by r.day desc, r.demoted, r.related desc, r.published_at desc, r.id desc;
end;
$$;

--
-- Name: feed_recap(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.feed_recap() RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  -- 沒看過的朋友紀錄至少幾則才出現
  c_min_unseen constant integer := 6;
  -- 卡片上最多放幾張照片（一則紀錄一張）
  c_max_photos constant integer := 6;
  v_user uuid := private.require_active_user();
  v_seen timestamptz;
  v_result jsonb;
begin
  -- 鎖住這一列：兩個裝置同時打開動態時只出現在一邊
  select s.feed_recap_seen_at into v_seen from public.user_settings s where s.user_id = v_user for update;
  insert into public.user_settings (user_id, feed_recap_seen_at) values (v_user, now())
    on conflict (user_id) do update set feed_recap_seen_at = excluded.feed_recap_seen_at;
  if v_seen is null then
    return null;
  end if;

  -- 範圍和動態（feed_page）一樣：沒有「不看動態」的好友發的、我看得到的紀錄
  with friends as materialized (
    select f.friend_id
    from private.friend_ids(v_user) f(friend_id)
    where not exists (
      select 1 from public.friend_preferences fp
      where fp.user_id = v_user and fp.friend_id = f.friend_id and fp.mute_feed
    )
  ),
  unseen as materialized (
    select p.id, p.author_id, p.published_at
    from public.posts p
    where p.kind = 'cook' and p.visibility = 'friends' and p.deleted_at is null
      and p.published_at > v_seen
      and p.author_id in (select fr.friend_id from friends fr)
      and private.can_view_post(v_user, p.id)
  ),
  authors as (
    select u.author_id, i.display_name, max(u.published_at) as latest
    from unseen u
    join public.user_identities i on i.user_id = u.author_id
    group by u.author_id, i.display_name
  ),
  top as (
    select u.id, u.author_id, u.published_at
    from unseen u
    order by u.published_at desc, u.id desc
    limit c_max_photos
  )
  select jsonb_build_object(
    'authors', (select jsonb_agg(jsonb_build_object('id', a.author_id, 'name', a.display_name) order by a.latest desc, a.author_id) from authors a),
    'cooks', (
      select jsonb_agg(jsonb_build_object(
          'cook_id', t.id,
          'author_id', t.author_id,
          'author_name', i.display_name,
          'title', c.title,
          'photos', coalesce((
            select jsonb_agg(jsonb_build_object('thumb_path', ph.thumb_path, 'feed_path', ph.feed_path, 'width', ph.width, 'height', ph.height) order by ph.sort_order)
            from public.photos ph where ph.owner_type = 'cook' and ph.owner_id = t.id
          ), '[]'::jsonb)
        ) order by t.published_at desc, t.id desc)
      from top t
      join public.cooks c on c.id = t.id
      join public.user_identities i on i.user_id = t.author_id
    )
  )
  into v_result
  where (select count(*) from unseen) >= c_min_unseen;

  return v_result;
end;
$$;

--
-- Name: feed_recap_peek(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.feed_recap_peek() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
begin
  return private.feed_recap_data(
    v_user,
    (select s.feed_recap_seen_at from public.user_settings s where s.user_id = v_user)
  );
end;
$$;

--
-- Name: feed_status(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.feed_status() RETURNS TABLE(latest_post_id uuid, latest_published_at timestamp with time zone, has_new boolean, seen_published_at timestamp with time zone, seen_post_id uuid)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
  v_at timestamptz;
  v_id uuid;
begin
  select s.feed_seen_at, s.feed_seen_post_id into v_at, v_id from public.user_settings s where s.user_id = v_user;

  return query
  with cand as materialized (
    select c.id, c.author_id, c.published_at
    from private.feed_candidates(v_user) c
    where c.kind <> 'seasonal'
    order by c.published_at desc, c.id desc
  ),
  latest as (
    select c.id, c.published_at
    from cand c
    where private.can_view_post(v_user, c.id)
    order by c.published_at desc, c.id desc
    limit 1
  )
  select
    l.id,
    l.published_at,
    v_at is not null and exists (
      select 1 from cand c
      where (c.published_at, c.id) > (v_at, v_id)
        and c.author_id is distinct from v_user
        and private.can_view_post(v_user, c.id)
    ),
    v_at,
    v_id
  from (select 1) one
  left join latest l on true;
end;
$$;

--
-- Name: ancestors; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ancestors (
    id uuid DEFAULT private.uuid_v7() NOT NULL,
    key text NOT NULL,
    url text NOT NULL,
    kind text NOT NULL,
    title text,
    thumbnail_url text,
    site_name text,
    domain text NOT NULL,
    embeddable boolean DEFAULT false NOT NULL,
    fetch_status text NOT NULL,
    fetched_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ancestors_domain_check CHECK (((btrim(domain) <> ''::text) AND (char_length(domain) <= 253))),
    CONSTRAINT ancestors_fetch_status_check CHECK ((fetch_status = ANY (ARRAY['ok'::text, 'partial'::text, 'failed'::text]))),
    CONSTRAINT ancestors_id_check CHECK (private.is_uuid_v7(id)),
    CONSTRAINT ancestors_key_check CHECK (((btrim(key) <> ''::text) AND (char_length(key) <= 600))),
    CONSTRAINT ancestors_kind_check CHECK ((kind = ANY (ARRAY['video'::text, 'article'::text, 'post'::text, 'link'::text]))),
    CONSTRAINT ancestors_site_name_check CHECK ((char_length(site_name) <= 100)),
    CONSTRAINT ancestors_thumbnail_url_check CHECK (((thumbnail_url ~ '^https?://'::text) AND (char_length(thumbnail_url) <= 2000))),
    CONSTRAINT ancestors_title_check CHECK ((char_length(title) <= 300)),
    CONSTRAINT ancestors_url_check CHECK (((url ~ '^https?://'::text) AND (char_length(url) <= 2000)))
);

--
-- Name: find_ancestor(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.find_ancestor(p_key text) RETURNS public.ancestors
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select a.* from public.ancestors a where a.key = p_key;
$$;

--
-- Name: find_by_friend_code(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.find_by_friend_code(p_code text) RETURNS TABLE(result text, user_id uuid, display_name text)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
  v_owner uuid;
  v_status text;
  v_requested_by uuid;
begin
  if not private.consume_friend_code_lookup(v_user) then
    return query select 'rate_limited'::text, null::uuid, null::text;
    return;
  end if;
  v_owner := private.resolve_friend_code(v_user, p_code);
  if v_owner is null then
    return query select 'not_found'::text, null::uuid, null::text;
    return;
  end if;
  if v_owner = v_user then
    return query select 'self'::text, v_owner, i.display_name from public.user_identities i where i.user_id = v_owner;
    return;
  end if;
  select f.status, f.requested_by into v_status, v_requested_by from public.friendships f
    where f.user_low_id = least(v_user, v_owner) and f.user_high_id = greatest(v_user, v_owner);
  return query
    select case
        when v_status = 'accepted' then 'friends'
        when v_status = 'pending' and v_requested_by = v_user then 'pending_sent'
        when v_status = 'pending' then 'pending_received'
        else 'ok'
      end,
      v_owner,
      i.display_name
    from public.user_identities i where i.user_id = v_owner;
end;
$$;

--
-- Name: friend_suggestions(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.friend_suggestions() RETURNS TABLE(user_id uuid, display_name text, mutual_names text[], more_mutuals boolean, mutual_ids uuid[])
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select * from private.friend_suggestion_rows(private.require_active_user(), 10);
$$;

--
-- Name: has_new_suggestions(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.has_new_suggestions() RETURNS boolean
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_uid uuid := private.require_active_user();
  v_seen timestamptz;
begin
  if not private.has_few_friends(v_uid) then
    return false;
  end if;
  select s.suggestions_seen_at into v_seen from public.user_settings s where s.user_id = v_uid;
  return exists (
    select 1 from private.friend_suggestion_rows(v_uid, 3) r
    where v_seen is null or (
      select min(greatest(a.accepted_at, b.accepted_at))
      from private.friend_ids(v_uid) m(id)
      join public.friendships a on a.status = 'accepted'
        and a.user_low_id = least(v_uid, m.id) and a.user_high_id = greatest(v_uid, m.id)
      join public.friendships b on b.status = 'accepted'
        and b.user_low_id = least(r.user_id, m.id) and b.user_high_id = greatest(r.user_id, m.id)
    ) > v_seen
  );
end;
$$;

--
-- Name: has_unread_notifications(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.has_unread_notifications() RETURNS boolean
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
  v_seen timestamptz;
begin
  select s.notifications_seen_at into v_seen from public.user_settings s where s.user_id = v_user;
  -- 先用便宜的條件留下還沒看過的，看不看得到最後才判斷
  return exists (
    select 1
    from (
      select n from public.notifications n
      where n.user_id = v_user and n.read_at is null and (v_seen is null or n.updated_at > v_seen)
      offset 0
    ) u
    where private.can_view_notification(v_user, u.n)
  );
end;
$$;

--
-- Name: hide_welcome_post(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.hide_welcome_post(p_post_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
begin
  delete from public.posts p
    where p.id = p_post_id and p.kind = 'member_joined' and p.author_id = v_user;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
end;
$$;

--
-- Name: hook_before_user_created(jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.hook_before_user_created(event jsonb) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if event #>> '{user,app_metadata,provider}' = 'email'
     and event #>> '{user,app_metadata,invite_signup}' is distinct from 'true' then
    return jsonb_build_object('error', jsonb_build_object('http_code', 403, 'message', 'signup_requires_invite'));
  end if;
  return '{}'::jsonb;
end;
$$;

--
-- Name: invite_card(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.invite_card() RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_uid uuid := private.require_active_user();
  v_state jsonb;
  v_next jsonb;
begin
  -- 先不鎖：大多數時候狀態不會變，直接回
  select s.invite_card into v_state from public.user_settings s where s.user_id = v_uid;
  if not found then
    return jsonb_build_object('show', false, 'remaining', 0, 'started', null);
  end if;
  v_next := private.invite_card_next(v_uid, v_state);
  -- 時間比的是時間本身，不比字串（存的時候的時區格式可能不同）
  if (v_next->'state'->>'appearances')::integer = (v_state->>'appearances')::integer
     and (v_next->'state'->>'shownAt')::timestamptz is not distinct from (v_state->>'shownAt')::timestamptz
     and (v_next->'state'->>'closedAt')::timestamptz is not distinct from (v_state->>'closedAt')::timestamptz then
    return v_next - 'state';
  end if;

  -- 要寫：鎖住這一列重新讀、重新算（兩個裝置同時打開時只算一次）
  select s.invite_card into v_state from public.user_settings s where s.user_id = v_uid for update;
  v_next := private.invite_card_next(v_uid, v_state);
  update public.user_settings s
     set invite_card = v_next->'state'
   where s.user_id = v_uid
     and s.invite_card is distinct from v_next->'state';

  return v_next - 'state';
end;
$$;

--
-- Name: invite_inviter_name(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.invite_inviter_name(p_invite_id uuid) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select idn.display_name
  from public.invites i
  join public.user_identities idn on idn.user_id = i.invited_by
  where i.id = p_invite_id;
$$;

--
-- Name: invite_preview(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.invite_preview(p_invite_id uuid) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select jsonb_build_object(
    'inviter_name', idn.display_name,
    'inviter_avatar_path', (
      select ph.thumb_path
      from public.photos ph
      where ph.owner_type = 'avatar' and ph.user_id = i.invited_by
      limit 1
    ),
    'cooks', case when i.befriend_inviter then coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', x.id,
          'title', x.title,
          'subtitle', x.subtitle,
          'cooked_on', x.cooked_on,
          'feed_path', x.feed_path,
          'thumb_path', x.thumb_path
        )
        order by x.cooked_on desc, x.published_at desc, x.id desc
      )
      from (
        select c.id, c.title, c.subtitle, c.cooked_on, c.published_at, ph.feed_path, ph.thumb_path
        from public.cooks c
        join lateral (
          select p.feed_path, p.thumb_path
          from public.photos p
          where p.owner_type = 'cook' and p.owner_id = c.id
          order by p.sort_order
          limit 1
        ) ph on true
        where c.user_id = i.invited_by
          and c.status = 'published'
          and c.visibility = 'friends'
          and c.deleted_at is null
          and c.purged_at is null
        order by c.cooked_on desc, c.published_at desc, c.id desc
        limit 4
      ) x
    ), '[]'::jsonb) else '[]'::jsonb end
  )
  from public.invites i
  join public.user_profiles up on up.user_id = i.invited_by and up.status = 'active'
  join public.user_identities idn on idn.user_id = i.invited_by
  where i.id = p_invite_id
    and i.status = 'pending'
    and i.expires_at > now();
$$;

--
-- Name: list_ancestors_to_refresh(uuid, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.list_ancestors_to_refresh(p_after uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 20) RETURNS TABLE(id uuid, key text, url text)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $_$
  select a.id, a.key, a.url
  from public.ancestors a
  where (p_after is null or a.id > p_after)
    and (
      a.domain ~ '(^|\.)(facebook|fb|instagram)\.com$'
      or (a.thumbnail_url ~* '[?&](oe|x-expires|expires|x-amz-expires|x-goog-expires)='
          and a.thumbnail_url !~ '/storage/v1/object/public/link-thumbnails/')
    )
  order by a.id
  limit least(greatest(coalesce(p_limit, 20), 1), 100);
$_$;

--
-- Name: list_stale_feedback_screenshots(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.list_stale_feedback_screenshots(p_limit integer DEFAULT 100) RETURNS SETOF text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select o.name from storage.objects o
  where o.bucket_id = 'feedback'
    and o.created_at < now() - interval '24 hours'
    and not exists (
      select 1 from public.feedback f
      cross join lateral generate_series(1, f.screenshot_count) as g(n)
      where f.screenshots_deleted_at is null
        and (f.handled_at is null or f.handled_at > now() - interval '30 days')
        and o.name = format('users/%s/%s/%s.webp', f.user_id, f.id, g.n)
    )
  order by o.name
  limit least(greatest(coalesce(p_limit, 100), 1), 1000);
$$;

--
-- Name: list_stale_share_previews(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.list_stale_share_previews(p_limit integer DEFAULT 100) RETURNS SETOF text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select o.name from storage.objects o
  where o.bucket_id = 'share-previews'
    and o.created_at < now() - interval '24 hours'
    and not exists (
      select 1 from public.share_links s
      where s.revoked_at is null and s.og_image_id is not null
        and o.name = s.user_id::text || '/' || s.og_image_id::text || '.jpg'
    )
  order by o.name
  limit least(greatest(coalesce(p_limit, 100), 1), 1000);
$$;

--
-- Name: log_error(text, text, text, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.log_error(p_kind text, p_location text, p_severity text, p_app_version text DEFAULT NULL::text, p_platform text DEFAULT NULL::text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
begin
  if auth.uid() is null then
    raise exception '請先登入' using errcode = '42501';
  end if;
  if p_kind is null or p_kind !~ '^[a-z0-9_]{1,64}$' then
    raise exception '錯誤類型只能是小寫英數與底線' using errcode = '22023';
  end if;
  if p_location is null or char_length(p_location) not between 1 and 100 then
    raise exception '畫面名稱長度不對' using errcode = '22023';
  end if;
  if p_severity is null or p_severity not in ('info', 'warning', 'critical') then
    raise exception '嚴重程度不在清單內' using errcode = '22023';
  end if;
  if p_platform is not null and p_platform not in ('ios', 'android', 'desktop') then
    raise exception '平台不在清單內' using errcode = '22023';
  end if;
  if p_app_version is not null and char_length(p_app_version) > 32 then
    raise exception '版本太長' using errcode = '22023';
  end if;

  if (select count(*) from public.error_logs
      where source = 'client' and first_at > now() - interval '1 hour') >= 200 then
    return;
  end if;

  perform private.log_error('client', p_kind, p_location, p_severity, p_app_version, p_platform);
end;
$_$;

--
-- Name: look_invite_suggestions(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.look_invite_suggestions(p_wish_id uuid DEFAULT NULL::uuid, p_cook_id uuid DEFAULT NULL::uuid) RETURNS TABLE(friend_id uuid, reason text)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
  v_cook public.cooks;
  v_wish public.wishes;
  v_keys uuid[];
  v_title text;
  v_item private.match_items;
begin
  if p_cook_id is not null then
    select * into v_cook from public.cooks c where c.id = p_cook_id and c.user_id = v_user and c.deleted_at is null;
  end if;
  -- 草稿掛的想做（自己沒刪除的）；沒傳 p_wish_id 就用草稿記著的
  select * into v_wish from public.wishes w
  where w.user_id = v_user and w.deleted_at is null and w.id = coalesce(p_wish_id, v_cook.wish_id);
  if v_cook.id is null and v_wish.id is null then
    return;
  end if;

  -- 草稿還沒有比對的資料，當場組一筆：菜名看這篇的（還沒寫就用想做的），來源看這篇、這個版本與掛著的想做
  v_keys := private.match_source_keys(array_remove(array[v_cook.version_id, v_wish.id], null) || array(
    select coalesce(s.ancestor_id, sc.version_id)
    from public.cook_sources s
    left join public.cooks sc on sc.id = s.source_cook_id
    where s.cook_id = v_cook.id and s.kind <> 'uses' and coalesce(s.ancestor_id, sc.version_id) is not null
  ));
  v_title := coalesce(nullif(btrim(v_cook.title), ''), v_wish.title);
  v_item.cook_id := v_cook.id;
  v_item.wish_id := case when v_cook.id is null then v_wish.id end;
  v_item.user_id := v_user;
  v_item.title_key := private.match_title_key(v_title);
  v_item.title_dish := private.match_title_dish(v_title);
  v_item.source_keys := v_keys;
  v_item.has_source := private.match_has_source(v_keys, v_user);

  return query
  with pair as materialized (
    select p.* from private.match_pairs(array[v_item], array(select private.friend_ids(v_user))) p
  ),
  source as (
    select sw.user_id as id
    from public.wishes sw
    where v_wish.source_wish_id is not null and sw.id = v_wish.source_wish_id
      and sw.deleted_at is null and sw.shared_to_feed
      and private.is_friend(v_user, sw.user_id) and private.can_view_post(v_user, sw.id)
  ),
  -- 已經做過這道的朋友（以呼叫者看得到的紀錄為準）
  done as (
    select distinct ck.user_id as id
    from pair p
    join public.cooks ck on ck.id = p.other_cook_id
    where ck.user_id <> v_user and ck.status = 'published' and ck.deleted_at is null and ck.purged_at is null
      and private.is_friend(v_user, ck.user_id) and private.can_view_cook(v_user, ck.id)
  ),
  also as (
    -- 同一則想做（掛著的想做）也想做的朋友
    select r.user_id as id
    from private.wish_companion_rows(v_user, array[v_wish.id]) r
    where v_wish.id is not null and r.kind = 'also' and r.user_id is not null and private.is_friend(v_user, r.user_id)
    union
    -- 同一道菜、分享到動態、還沒做過的想做
    select w.user_id
    from pair p
    join public.wishes w on w.id = p.other_wish_id
    where w.user_id <> v_user and w.deleted_at is null and w.shared_to_feed and w.done_at is null
      and not exists (
        select 1 from public.cooks ck
        where ck.id = w.cooked_cook_id and ck.status = 'published' and ck.deleted_at is null and ck.purged_at is null
      )
      and private.is_friend(v_user, w.user_id) and private.can_view_post(v_user, w.id)
  )
  select s.id, 'source'::text from source s
  union all
  select a.id, 'also'::text from also a
  where not exists (select 1 from source s where s.id = a.id)
    and not exists (select 1 from done d where d.id = a.id);
end;
$$;

--
-- Name: mark_feed_recap_seen(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.mark_feed_recap_seen() RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
begin
  insert into public.user_settings (user_id, feed_recap_seen_at) values (v_user, now())
    on conflict (user_id) do update set feed_recap_seen_at = excluded.feed_recap_seen_at;
end;
$$;

--
-- Name: mark_feed_seen(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.mark_feed_seen(p_post_id uuid DEFAULT NULL::uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
  v_at timestamptz;
  v_id uuid;
begin
  insert into public.user_settings (user_id) values (v_user) on conflict (user_id) do nothing;
  select s.feed_seen_at, s.feed_seen_post_id into v_at, v_id
  from public.user_settings s where s.user_id = v_user for update;

  if v_at is null then
    update public.user_settings s
    set feed_seen_at = now(), feed_seen_post_id = 'ffffffff-ffff-ffff-ffff-ffffffffffff'
    where s.user_id = v_user;
    return;
  end if;

  if p_post_id is null then
    return;
  end if;

  update public.user_settings s
  set feed_seen_at = c.published_at, feed_seen_post_id = c.id
  from private.feed_candidates(v_user) c
  where s.user_id = v_user
    and c.id = p_post_id
    and c.kind <> 'seasonal'
    and c.author_id is distinct from v_user
    and (c.published_at, c.id) > (v_at, v_id)
    and private.can_view_post(v_user, c.id);
end;
$$;

--
-- Name: mark_feedback_screenshots_deleted(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.mark_feedback_screenshots_deleted() RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_count integer;
begin
  update public.feedback f set screenshots_deleted_at = now()
  where f.screenshot_count > 0
    and f.screenshots_deleted_at is null
    and f.handled_at <= now() - interval '30 days'
    and not exists (
      select 1 from storage.objects o
      where o.bucket_id = 'feedback' and o.name like format('users/%s/%s/', f.user_id, f.id) || '%'
    );
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

--
-- Name: mark_notifications_read(uuid[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.mark_notifications_read(p_ids uuid[] DEFAULT NULL::uuid[]) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
begin
  update public.notifications n set read_at = now()
  where n.user_id = v_user and n.read_at is null and (p_ids is null or n.id = any (p_ids));
end;
$$;

--
-- Name: mark_notifications_seen(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.mark_notifications_seen() RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
begin
  update public.user_settings set notifications_seen_at = now() where user_id = v_user;
end;
$$;

--
-- Name: mark_suggestions_seen(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.mark_suggestions_seen() RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_uid uuid := private.require_active_user();
begin
  update public.user_settings s set suggestions_seen_at = now() where s.user_id = v_uid;
end;
$$;

--
-- Name: mark_wish_done(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.mark_wish_done(p_id uuid) RETURNS public.wishes
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
  v_wish public.wishes;
begin
  update public.wishes w set done_at = coalesce(w.done_at, now())
    where w.id = p_id and w.user_id = v_user and w.deleted_at is null
    returning * into v_wish;
  if not found then
    raise exception 'wish_not_found' using errcode = 'P0002';
  end if;
  return v_wish;
end;
$$;

--
-- Name: mutual_friends_preview(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.mutual_friends_preview(p_user_id uuid) RETURNS TABLE(mutual_names text[], more_mutuals boolean)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
begin
  -- is_friend_of_friend 已經排除自己、好友、彼此封鎖
  if not private.is_friend_of_friend(v_user, p_user_id)
     or not exists (select 1 from public.user_profiles p where p.user_id = p_user_id and p.status = 'active') then
    return;
  end if;

  return query
  select m.mutual_names, m.more_mutuals from private.mutual_friends(v_user, array[p_user_id]) m;
end;
$$;

--
-- Name: my_blocks(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.my_blocks() RETURNS TABLE(blocked_user_id uuid, display_name text, created_at timestamp with time zone)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
begin
  return query
  select b.blocked_user_id, i.display_name, b.created_at
  from public.blocks b
  join public.user_identities i on i.user_id = b.blocked_user_id
  where b.user_id = v_user
  order by b.created_at desc, b.blocked_user_id;
end;
$$;

--
-- Name: my_dishes(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.my_dishes() RETURNS TABLE(group_key text, dish_id text, dish_name text, cover_cook_id uuid, cover_photo_id uuid, cover_thumb_path text, last_cook_id uuid, last_cooked_on date, last_title text, first_cooked_on date, cook_count integer, versions jsonb)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select * from private.dishes_of((select auth.uid()), (select auth.uid()));
$$;

--
-- Name: my_feedback(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.my_feedback(p_id uuid) RETURNS TABLE(kind text, message text, created_at timestamp with time zone, reply text)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
begin
  return query
  select f.kind, f.message, f.created_at, f.reply from public.feedback f where f.id = p_id and f.user_id = v_user;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
end;
$$;

--
-- Name: my_friend_cards(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.my_friend_cards() RETURNS TABLE(friend_id uuid, display_name text, bio text, avatar_path text, muted boolean, look_muted boolean, lines jsonb, joined_at timestamp with time zone)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
  v_friends uuid[];  -- 打得開的好友
  v_shown uuid[];    -- 其中要給摘要的（沒有設不看動態）
begin
  select coalesce(array_agg(f.id), '{}'),
         coalesce(array_agg(f.id) filter (where not exists (
           select 1 from public.friend_preferences p where p.user_id = v_user and p.friend_id = f.id and p.mute_feed
         )), '{}')
    into v_friends, v_shown
  from private.friend_ids(v_user) f(id)
  where private.can_open_person(v_user, f.id);

  return query
  with
  -- 他那一邊的每一件事：看得到的已發佈紀錄，和分享中的想做。
  -- v_shown 都是打得開的好友，看得到的條件直接寫（和 can_view_cook、can_view_post 對好友的判斷相同）
  theirs as materialized (
    select c.user_id as friend_id, c.id as key, c.id as cook_id, null::uuid as wish_id,
           c.title, true as done, c.published_at as at
    from public.cooks c
    where c.user_id = any (v_shown)
      and c.status = 'published' and c.deleted_at is null and c.purged_at is null and c.visibility = 'friends'
    union all
    -- 標成做過了、或寫出的紀錄還在的想做算做過；寫出的紀錄看得到時，那筆紀錄自己就在上面
    select w.user_id, w.id, null, w.id, w.title, w.done_at is not null or ck.id is not null,
           coalesce(w.done_at, wp.published_at, w.created_at)
    from public.wishes w
    left join public.posts wp on wp.id = w.id
    left join public.cooks ck on ck.id = w.cooked_cook_id
      and ck.status = 'published' and ck.deleted_at is null and ck.purged_at is null
    where w.user_id = any (v_shown) and w.deleted_at is null and w.shared_to_feed
      and (ck.id is null or ck.visibility <> 'friends')
  ),
  first_item as materialized (
    select distinct on (t.friend_id) t.*
    from theirs t
    order by t.friend_id, t.at desc, t.done desc, t.cook_id nulls last, t.key desc
  ),
  -- 他的事裡和第 1 行同一道菜的。只拿第 1 行那一筆去比，不把他全部的事兩兩比
  same_dish as materialized (
    select f.friend_id, coalesce(p.other_cook_id, p.other_wish_id) as key
    from private.match_pairs(
      array(
        select mi from private.match_items mi where mi.cook_id in (select f.key from first_item f)
        union all
        select mi from private.match_items mi where mi.wish_id in (select f.key from first_item f)
      ),
      v_shown
    ) p
    join first_item f on f.key = coalesce(p.cook_id, p.wish_id)
  ),
  second_item as materialized (
    select distinct on (t.friend_id) t.*
    from theirs t
    join first_item f on f.friend_id = t.friend_id and f.key <> t.key
    where not exists (select 1 from same_dish s where s.friend_id = t.friend_id and s.key = t.key)
    order by t.friend_id, t.at desc, t.done desc, t.cook_id nulls last, t.key desc
  ),
  item as materialized (
    select 1 as pos, f.* from first_item f
    union all
    select 2, s.* from second_item s
  ),
  -- 這兩行各自對到我的哪些（我自己全部的：含只有自己看的紀錄、沒分享的想做）。
  -- 一行一行比，關係才不會拿他同一道菜的另一筆來寫
  hit as materialized (
    select coalesce(p.cook_id, p.wish_id) as their_key, coalesce(p.other_cook_id, p.other_wish_id) as my_key
    from private.match_pairs(
      array(
        select mi from private.match_items mi where mi.cook_id in (select i.key from item i)
        union all
        select mi from private.match_items mi where mi.wish_id in (select i.key from item i)
      ),
      array[v_user]
    ) p
  ),
  mine as (
    select h.their_key, c.id as key, c.id as cook_id, null::uuid as wish_id, true as done, c.published_at as at
    from hit h
    join public.cooks c on c.id = h.my_key
    where c.user_id = v_user and c.status = 'published' and c.deleted_at is null and c.purged_at is null
    union all
    select h.their_key, w.id, ck.id, w.id, w.done_at is not null or ck.id is not null,
           coalesce(ck.published_at, w.done_at, wp.published_at, w.created_at)
    from hit h
    join public.wishes w on w.id = h.my_key
    left join public.posts wp on wp.id = w.id and w.shared_to_feed
    left join public.cooks ck on ck.id = w.cooked_cook_id
      and ck.status = 'published' and ck.deleted_at is null and ck.purged_at is null
    where w.user_id = v_user and w.deleted_at is null
  ),
  -- 做過的優先（做過也想做算做過），再挑最近的
  my_best as (
    select distinct on (m.their_key) m.*
    from mine m
    order by m.their_key, m.done desc, m.at desc, m.cook_id nulls last, m.key desc
  ),
  card as (
    select i.friend_id, jsonb_agg(jsonb_build_object(
      'kind', case
        when m.key is null then case when i.done then 'cooked' else 'wants' end
        when i.done and m.done then 'both_cooked'
        when i.done then 'they_cooked_i_want'
        when m.done then 'i_cooked_they_want'
        else 'both_want'
      end,
      'dish_name', i.title,
      'their_cook_id', i.cook_id,
      'their_wish_id', i.wish_id,
      'their_thumb_path', tt.path,
      'their_thumb_url', tt.url,
      'my_cook_id', m.cook_id,
      'my_wish_id', case when m.cook_id is null then m.wish_id end,
      'my_thumb_path', mt.path,
      'my_thumb_url', mt.url,
      'at', i.at
    ) order by i.pos) as lines
    from item i
    left join my_best m on m.their_key = i.key
    -- 祖先只查挑出來的這幾筆
    cross join lateral private.card_item_thumb(
      i.cook_id,
      case
        when i.cook_id is not null then
          array(select s.ancestor_id from public.cook_sources s where s.cook_id = i.cook_id and s.kind = 'ancestor')
        else array(select w.ancestor_id from public.wishes w where w.id = i.wish_id and w.ancestor_id is not null)
      end
    ) tt
    cross join lateral private.card_item_thumb(
      m.cook_id,
      case
        when m.cook_id is not null then
          array(select s.ancestor_id from public.cook_sources s where s.cook_id = m.cook_id and s.kind = 'ancestor')
        else array(select w.ancestor_id from public.wishes w where w.id = m.wish_id and w.ancestor_id is not null)
      end
    ) mt
    group by i.friend_id
  ),
  av as materialized (select private.avatar_map(v_friends) as m)
  select
    f.id,
    i.display_name,
    i.bio,
    av.m ->> f.id::text,
    coalesce(pr.mute_feed, false),
    coalesce(pr.mute_look_invites, false),
    coalesce(card.lines, '[]'::jsonb),
    i.created_at
  from unnest(v_friends) f(id)
  cross join av
  join public.user_identities i on i.user_id = f.id
  join public.friendships fr on fr.user_low_id = least(v_user, f.id) and fr.user_high_id = greatest(v_user, f.id)
  left join public.friend_preferences pr on pr.user_id = v_user and pr.friend_id = f.id
  left join card on card.friend_id = f.id
  left join first_item latest on latest.friend_id = f.id
  -- 照他最新的一件事排，只看他那一邊：我做了什麼不會讓卡片往上跑
  order by coalesce(pr.mute_feed, false), latest.at desc nulls last, fr.accepted_at desc, f.id;
end;
$$;

--
-- Name: my_friend_code(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.my_friend_code() RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
  v_code text;
  v_try integer := 0;
begin
  select c.code into v_code from public.friend_codes c where c.user_id = v_user;
  while v_code is null loop
    v_try := v_try + 1;
    if v_try > 20 then
      raise exception 'friend_code_unavailable' using errcode = 'P0001';
    end if;
    begin
      -- 兩個裝置同時第一次打開：後到的沿用先建立的那一組
      insert into public.friend_codes (user_id, code) values (v_user, private.new_friend_code())
        on conflict (user_id) do nothing;
    exception when unique_violation then
      null; -- 代號和別人撞了，重抽
    end;
    select c.code into v_code from public.friend_codes c where c.user_id = v_user;
  end loop;
  return v_code;
end;
$$;

--
-- Name: my_friend_requests(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.my_friend_requests() RETURNS TABLE(friendship_id uuid, user_id uuid, display_name text, created_at timestamp with time zone, mutual_names text[], more_mutuals boolean, mutual_ids uuid[])
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
begin
  return query
  with req as materialized (
    select f.id, f.requested_by, f.created_at
    from public.friendships f
    where f.status = 'pending'
      and f.requested_by <> v_user
      and v_user in (f.user_low_id, f.user_high_id)
      and not private.is_blocked(v_user, f.requested_by)
  )
  select r.id, r.requested_by, i.display_name, r.created_at,
         coalesce(m.mutual_names, '{}'::text[]), coalesce(m.more_mutuals, false), coalesce(m.mutual_ids, '{}'::uuid[])
  from req r
  join public.user_identities i on i.user_id = r.requested_by
  left join private.mutual_friends(v_user, (select array_agg(q.requested_by) from req q)) m on m.other_id = r.requested_by
  order by r.created_at desc, r.id desc;
end;
$$;

--
-- Name: my_friends(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.my_friends() RETURNS TABLE(friend_id uuid, display_name text, muted boolean, latest_cook_title text, look_muted boolean, avatar_path text)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
begin
  return query
  with fr as (
    select case when f.user_low_id = v_user then f.user_high_id else f.user_low_id end as friend_id,
           f.accepted_at
    from public.friendships f
    where f.status = 'accepted' and v_user in (f.user_low_id, f.user_high_id)
  ),
  pm as materialized (
    select private.avatar_map(coalesce((select array_agg(fr.friend_id) from fr), '{}')) as m
  )
  select
    fr.friend_id,
    i.display_name,
    coalesce(p.mute_feed, false),
    lc.title,
    coalesce(p.mute_look_invites, false),
    pm.m ->> fr.friend_id::text
  from fr
  cross join pm
  join public.user_identities i on i.user_id = fr.friend_id
  left join public.friend_preferences p on p.user_id = v_user and p.friend_id = fr.friend_id
  left join lateral (
    select c.title, c.cooked_on
    from public.cooks c
    where c.user_id = fr.friend_id
      and c.status = 'published' and c.deleted_at is null -- 讓 cooks_user_cooked 用得上
      and private.can_view_cook(v_user, c.id)
    order by c.cooked_on desc, c.published_at desc, c.id desc
    limit 1
  ) lc on true
  order by lc.cooked_on desc nulls last, fr.accepted_at desc, fr.friend_id;
end;
$$;

--
-- Name: my_inviter(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.my_inviter() RETURNS TABLE(user_id uuid, display_name text)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
begin
  return query
  select i.invited_by, idn.display_name
  from public.user_profiles up
  join public.invites i on i.id = up.invite_id
  join public.user_identities idn on idn.user_id = i.invited_by
  where up.user_id = v_user
    and i.invited_by is not null
    and private.is_friend(v_user, i.invited_by)
    and not private.is_blocked(v_user, i.invited_by);
end;
$$;

--
-- Name: my_invites(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.my_invites() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_uid uuid := (select auth.uid());
  v_quota integer;
  v_used integer;
begin
  if not private.is_active_user() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select c.invite_quota into v_quota from public.app_config c;
  v_used := private.invite_quota_used(v_uid);
  return jsonb_build_object(
    'quota', v_quota,
    'remaining', greatest(v_quota - v_used, 0),
    'site_full', (select count(*) from public.user_profiles)
      + (select count(*) from public.invites i where i.status = 'pending' and i.expires_at > now())
      >= (select c.max_users from public.app_config c),
    'invites', coalesce((
      select jsonb_agg(
        case when i.status = 'pending' then
          jsonb_build_object('id', i.id, 'status', 'pending', 'created_at', i.created_at,
            'expires_at', i.expires_at, 'token', i.token,
            'join_name', (select r.name from public.join_requests r
                          where r.invite_id = i.id and r.owner_user_id = v_uid limit 1))
        else
          jsonb_build_object('id', i.id, 'status', 'accepted', 'created_at', i.created_at,
            'accepted_at', i.accepted_at, 'user_id', i.accepted_user_id,
            'display_name', idn.display_name,
            'blocked', i.accepted_user_id is not null and private.is_blocked(v_uid, i.accepted_user_id))
        end
        order by i.created_at, i.id)
      from public.invites i
      left join public.user_identities idn on idn.user_id = i.accepted_user_id
      where i.invited_by = v_uid and i.counts_toward_quota
        and (i.status = 'accepted' or (i.status = 'pending' and i.expires_at > now()))
    ), '[]'::jsonb)
  );
end;
$$;

--
-- Name: my_join_requests(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.my_join_requests() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
begin
  return coalesce((
    select jsonb_agg(
      jsonb_build_object('id', r.id, 'name', r.name, 'created_at', r.created_at, 'cook_title', c.title)
      order by r.created_at desc, r.id desc)
    from public.join_requests r
    left join public.cooks c on c.id = r.cook_id and c.deleted_at is null and c.purged_at is null
    where r.owner_user_id = v_user and r.status = 'pending' and r.created_at > now() - interval '30 days'
  ), '[]'::jsonb);
end;
$$;

--
-- Name: my_notifications(timestamp with time zone, uuid, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.my_notifications(p_before_updated_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 30) RETURNS TABLE(id uuid, type text, actor_names text[], actor_count integer, item_count integer, post_id uuid, post_kind text, post_title text, target_cook_id uuid, read_at timestamp with time zone, updated_at timestamp with time zone, reaction_kinds text[], feedback_id uuid, seasonal jsonb)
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

--
-- Name: my_sent_friend_requests(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.my_sent_friend_requests() RETURNS TABLE(user_id uuid, display_name text, created_at timestamp with time zone, mutual_names text[], more_mutuals boolean, mutual_ids uuid[])
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
begin
  return query
  with sent as materialized (
    select distinct on (x.other_id) x.other_id, x.requested_at
    from (
      select case when f.user_low_id = v_user then f.user_high_id else f.user_low_id end as other_id,
             f.created_at as requested_at, 0 as source
        from public.friendships f
        where f.status = 'pending' and f.requested_by = v_user
      union all
      select w.target_id, w.requested_at, 1
        from public.friend_request_waiting w
        where w.requester_id = v_user and w.expires_at > now()
    ) x
    where not private.is_blocked(v_user, x.other_id)
    order by x.other_id, x.source
  )
  select t.other_id, i.display_name, t.requested_at,
         coalesce(m.mutual_names, '{}'::text[]), coalesce(m.more_mutuals, false), coalesce(m.mutual_ids, '{}'::uuid[])
  from sent t
  join public.user_identities i on i.user_id = t.other_id
  left join private.mutual_friends(v_user, (select array_agg(q.other_id) from sent q)) m on m.other_id = t.other_id
  order by t.requested_at desc, t.other_id;
end;
$$;

--
-- Name: my_wish_collections(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.my_wish_collections() RETURNS TABLE(id uuid, name text, created_at timestamp with time zone, open_count integer, done_count integer, cover_wish_ids uuid[])
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select c.id, c.name, c.created_at,
    coalesce(s.open_count, 0), coalesce(s.done_count, 0), coalesce(cv.ids, '{}')
  from public.wish_collections c
  left join lateral (
    select count(*) filter (where w.cooked_cook_id is null and w.done_at is null)::integer as open_count,
           count(*) filter (where w.cooked_cook_id is not null or w.done_at is not null)::integer as done_count,
           max(i.created_at) as last_added_at
    from public.wish_collection_items i
    join public.wishes w on w.id = i.wish_id and w.deleted_at is null
    where i.collection_id = c.id
  ) s on true
  left join lateral (
    select array_agg(t.id order by t.added_at desc, t.created_at desc, t.id desc) as ids
    from (
      select w.id, w.created_at, i.created_at as added_at from public.wish_collection_items i
      join public.wishes w on w.id = i.wish_id and w.deleted_at is null
      where i.collection_id = c.id
      order by i.created_at desc, w.created_at desc, w.id desc
      limit 4
    ) t
  ) cv on true
  where c.user_id = (select auth.uid()) and c.deleted_at is null
  order by greatest(c.created_at, s.last_added_at) desc, c.id desc;
$$;

--
-- Name: my_wish_list(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.my_wish_list() RETURNS TABLE(wish jsonb, ancestor jsonb, cooked jsonb, source jsonb, companions jsonb)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
  v_ids uuid[] := array(select w.id from public.wishes w where w.user_id = v_user and w.deleted_at is null);
begin
  return query
  select to_jsonb(w), case when a.id is not null then to_jsonb(a) end,
    private.wish_cook_ref(v_user, w.cooked_cook_id),
    private.wish_cook_ref(v_user, w.source_cook_id),
    to_jsonb(s) - 'wish_id'
  from public.wishes w
  left join public.ancestors a on a.id = w.ancestor_id
  left join private.wish_social(v_user, v_ids) s on s.wish_id = w.id
  where w.id = any (v_ids)
  order by w.created_at desc, w.id desc;
end;
$$;

--
-- Name: open_share_link(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.open_share_link(p_token text) RETURNS uuid
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select x.cook_id
  from private.public_share_cook(p_token) x
  where private.is_active_user()
    and private.can_view_cook((select auth.uid()), x.cook_id);
$$;

--
-- Name: organize_cook_context(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.organize_cook_context(p_job uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_job public.background_jobs;
  v_cook public.cooks;
  v_version public.versions;
  v_cook_id uuid;
  v_compare jsonb := '[]';
  v_compare_ids jsonb := '[]';
  v_ancestors jsonb;
  v_uses jsonb;
  v_dishes jsonb := '[]';
  v_all text;
  v_dict jsonb;
  v_need_dish boolean;
begin
  select * into v_job from public.background_jobs j
    where j.id = p_job and j.kind = 'organize_cook' and j.status = 'running';
  if not found then
    raise exception 'job_not_running' using errcode = 'P0002';
  end if;

  begin
    v_cook_id := (v_job.payload ->> 'cook_id')::uuid;
  exception when others then
    return jsonb_build_object('empty', true);
  end;
  select * into v_cook from public.cooks c where c.id = v_cook_id;
  if not found or v_cook.user_id is null or v_cook.status <> 'published'
     or v_cook.deleted_at is not null or v_cook.purged_at is not null then
    return jsonb_build_object('empty', true);
  end if;
  select * into v_version from public.versions v where v.id = v_cook.version_id;

  -- 比較的對象：同一個版本目前標星的那一筆（不是自己）
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'title', c.title, 'body', left(coalesce(c.body, ''), 2000))), '[]'),
         coalesce(jsonb_agg(to_jsonb(c.id)), '[]')
    into v_compare, v_compare_ids
    from public.cooks c
    where c.id = v_version.starred_cook_id and c.id <> v_cook.id
      and c.status = 'published' and c.deleted_at is null and c.purged_at is null
      and (c.user_id = v_cook.user_id or c.visibility = 'friends')
      and private.can_view_cook(v_cook.user_id, c.id);

  -- 祖先的標題（只送標題，不看影片）
  select coalesce(jsonb_agg(left(a.title, 200) order by s.created_at, s.id), '[]') into v_ancestors
    from public.cook_sources s join public.ancestors a on a.id = s.ancestor_id
    where s.cook_id = v_cook.id and s.kind = 'ancestor' and a.title is not null and btrim(a.title) <> '';

  -- 「用了」的那幾筆的菜名（只送菜名；來源已刪除或墓碑的不送）
  select coalesce(jsonb_agg(left(u.title, 200) order by s.created_at, s.id), '[]') into v_uses
    from public.cook_sources s join public.cooks u on u.id = s.source_cook_id
    where s.cook_id = v_cook.id and s.kind = 'uses'
      and u.status = 'published' and u.deleted_at is null and u.purged_at is null and btrim(u.title) <> '';

  v_all := private.normalize_term(
    v_cook.title || ' ' || coalesce(v_cook.subtitle, '') || ' ' || coalesce(v_cook.body, '') || ' '
    || coalesce((select string_agg(e ->> 'title' || ' ' || (e ->> 'body'), ' ') from jsonb_array_elements(v_compare) e), '') || ' '
    || coalesce((select string_agg(e #>> '{}', ' ') from jsonb_array_elements(v_ancestors) e), ''));

  -- 一道菜的候選：版本還沒有一道菜，或是結尾對到的（可以改得更準）
  v_need_dish := v_version.dish_id is null or v_version.dish_matched_by = 'suffix';
  if v_need_dish then
    select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name) order by d.ord), '[]') into v_dishes
      from private.dish_candidates(v_cook.title, case when v_version.dish_matched_by = 'suffix' then v_version.dish_id end) d;
  end if;

  -- 食材、手法、廚具的候選
  select jsonb_build_object(
           'ingredients', coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'terms', x.terms) order by x.hit desc, x.id) filter (where x.kind = 'ingredient'), '[]'),
           'techniques', coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'terms', x.terms) order by x.hit desc, x.id) filter (where x.kind = 'technique'), '[]'),
           'equipment', coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'terms', x.terms) order by x.hit desc, x.id) filter (where x.kind = 'equipment'), '[]'))
    into v_dict
  from (
    select * from (
      select m.*, row_number() over (order by m.hit desc, m.kind, m.id) as rn
      from (
        select t.kind, t.id, t.name, t.terms,
               (select max(char_length(term)) from unnest(t.terms) term where term <> '' and position(term in v_all) > 0) as hit
        from (
          select 'ingredient' as kind, i.id, i.name, private.match_terms(i.name, i.aliases) as terms
            from public.dict_ingredients i where not i.deprecated
          union all
          select 'technique', q.id, q.name, private.match_terms(q.name, q.aliases)
            from public.dict_techniques q where not q.deprecated
          union all
          select 'equipment', e.id, e.name, private.match_terms(e.name, e.aliases)
            from public.dict_equipment_types e where not e.deprecated
        ) t
      ) m
      where m.hit is not null
    ) ranked
    where ranked.rn <= 60
  ) x;

  return jsonb_build_object(
    'empty', false,
    'user_id', v_cook.user_id,
    'cook_id', v_cook.id,
    'text_hash', private.cook_text_hash(v_cook.title, v_cook.body),
    'cook', jsonb_build_object('title', v_cook.title, 'subtitle', v_cook.subtitle, 'body', left(coalesce(v_cook.body, ''), 3000)),
    'ancestors', v_ancestors,
    'uses', v_uses,
    'compare', v_compare,
    'compare_ids', v_compare_ids,
    'has_dish', not v_need_dish,
    'dishes', v_dishes,
    'ingredients', v_dict -> 'ingredients',
    'techniques', v_dict -> 'techniques',
    'equipment', v_dict -> 'equipment');
end;
$$;

--
-- Name: person_dishes(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.person_dishes(p_user_id uuid) RETURNS TABLE(group_key text, dish_id text, dish_name text, cover_cook_id uuid, cover_photo_id uuid, cover_thumb_path text, last_cook_id uuid, last_cooked_on date, last_title text, first_cooked_on date, cook_count integer, versions jsonb)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
begin
  if not private.can_open_person(v_user, p_user_id) then
    return;
  end if;
  return query select * from private.dishes_of(p_user_id, v_user);
end;
$$;

--
-- Name: person_page(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.person_page(p_user_id uuid) RETURNS TABLE(display_name text, bio text, muted boolean, look_muted boolean)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
begin
  if not private.can_open_person(v_user, p_user_id) then
    return;
  end if;
  return query
  select i.display_name, i.bio, coalesce((
    select fp.mute_feed from public.friend_preferences fp where fp.user_id = v_user and fp.friend_id = p_user_id
  ), false), coalesce((
    select fp.mute_look_invites from public.friend_preferences fp where fp.user_id = v_user and fp.friend_id = p_user_id
  ), false)
  from public.user_identities i
  where i.user_id = p_user_id;
end;
$$;

--
-- Name: person_wishes(uuid, timestamp with time zone, uuid, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.person_wishes(p_user_id uuid, p_before_published_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 20) RETURNS TABLE(post_id uuid, author_id uuid, author_name text, published_at timestamp with time zone, has_more boolean, wish jsonb)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
  v_limit integer := least(greatest(coalesce(p_limit, 20), 1), 50);
begin
  if (p_before_published_at is null) <> (p_before_id is null) then
    raise exception 'invalid_cursor' using errcode = '22023';
  end if;
  if not private.can_open_person(v_user, p_user_id) then
    return;
  end if;

  return query
  with visible as materialized (
    select p.id, p.published_at
    from public.posts p
    where p.author_id = p_user_id and p.kind = 'wish' and p.visibility = 'friends' and p.deleted_at is null
      and (p_before_published_at is null or (p.published_at, p.id) < (p_before_published_at, p_before_id))
      and private.can_view_post(v_user, p.id)
    order by p.published_at desc, p.id desc
    limit v_limit + 1
  ),
  page as materialized (
    select v.* from visible v order by v.published_at desc, v.id desc limit v_limit
  )
  select pg.id, c.author_id, c.author_name, pg.published_at,
         (select count(*) from visible) > v_limit,
         c.wish
  from page pg
  cross join lateral public.post_card(pg.id) c
  order by pg.published_at desc, pg.id desc;
end;
$$;

--
-- Name: post_card(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.post_card(p_post_id uuid) RETURNS TABLE(post_id uuid, kind text, author_id uuid, author_name text, published_at timestamp with time zone, wish jsonb, member_joined jsonb)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
begin
  return query
  select
    p.id, p.kind, p.author_id, i.display_name, p.published_at,
    case when p.kind = 'wish' then (
      select jsonb_build_object(
        'title', w.title,
        'share_text', w.share_text,
        'ancestor', case when a.id is null then null else to_jsonb(a) end,
        'cooked_cook_id', case when private.can_view_cook(v_user, w.cooked_cook_id) then w.cooked_cook_id end,
        'cooked_title', case when private.can_view_cook(v_user, w.cooked_cook_id) then ck.title end,
        'source_cook_id', case when private.can_view_cook(v_user, w.source_cook_id) then w.source_cook_id end,
        'also_count', coalesce(ws.also_count, 0),
        'also_name', ws.also_name,
        'also_user_ids', to_jsonb(coalesce(ws.also_user_ids, '{}')),
        'cooked_count', coalesce(ws.cooked_count, 0),
        'cooked_name', ws.cooked_name,
        'cooked_user_ids', to_jsonb(coalesce(ws.cooked_user_ids, '{}')),
        'already_mine', coalesce(ws.already_mine, false),
        'also_names', to_jsonb(coalesce(ws.also_names, '{}')),
        'cooked_names', to_jsonb(coalesce(ws.cooked_names, '{}')),
        'you_also', coalesce(ws.you_also, false),
        'you_cooked', coalesce(ws.you_cooked, false)
      ) || private.wish_origin(v_user, w.id)
      from public.wishes w
      left join public.ancestors a on a.id = w.ancestor_id
      left join public.cooks ck on ck.id = w.cooked_cook_id
      left join private.wish_social(v_user, array[p.id]) ws on ws.wish_id = w.id
      where w.id = p.id
    ) end,
    case when p.kind = 'member_joined' then (
      select jsonb_build_object(
        'inviter_id', p.venue_user_id,
        'inviter_name', ii.display_name,
        'relation', private.welcome_relation(v_user, p.author_id)
      )
      from public.user_identities ii where ii.user_id = p.venue_user_id
    ) end
  from public.posts p
  left join public.user_identities i on i.user_id = p.author_id
  where p.id = p_post_id
    and p.kind in ('wish', 'member_joined')
    and p.deleted_at is null
    and private.can_view_post(v_user, p.id);
end;
$$;

--
-- Name: post_reactors(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.post_reactors(p_post_id uuid) RETURNS TABLE(kind text, level text, person integer, user_id uuid, display_name text, created_at timestamp with time zone)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
begin
  if not private.can_view_post(v_user, p_post_id)
     or not exists (select 1 from public.posts p where p.id = p_post_id and p.deleted_at is null) then
    raise exception 'post_not_found' using errcode = 'P0002';
  end if;

  return query
  select
    x.kind,
    x.level,
    (dense_rank() over (order by x.first_at, x.user_id))::integer,
    case when x.level <> 'anonymous' then x.user_id end,
    case when x.level <> 'anonymous' then i.display_name end,
    x.created_at
  from (
    select r.kind, r.user_id, r.created_at, private.identity_level(v_user, r.user_id) as level,
      min(r.created_at) over (partition by r.user_id) as first_at
    from public.reactions r
    where r.post_id = p_post_id
      and not private.is_blocked(v_user, r.user_id)
  ) x
  left join public.user_identities i on i.user_id = x.user_id and x.level <> 'anonymous'
  order by x.created_at, x.kind, x.user_id;
end;
$$;

--
-- Name: post_social(uuid[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.post_social(p_post_ids uuid[]) RETURNS TABLE(post_id uuid, reactions jsonb, comment_count integer, latest_comment jsonb, reactor_count integer, preview_comments jsonb)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  with me as (
    select (select auth.uid()) as uid
  ),
  blocked as (
    select b.blocked_user_id as user_id from public.blocks b where b.user_id = (select uid from me)
    union
    select b.user_id from public.blocks b where b.blocked_user_id = (select uid from me)
  ),
  ids as (
    select t.pid, t.ord, private.can_view_post((select uid from me), t.pid) as visible
    from unnest(p_post_ids[1:50]) with ordinality as t(pid, ord)
  )
  select
    ids.pid,
    coalesce((
      select jsonb_agg(
        jsonb_build_object('kind', x.kind, 'count', x.n, 'mine', x.mine)
        order by x.n desc, x.first_at
      )
      from (
        select r.kind, count(*)::int as n, bool_or(r.user_id = (select uid from me)) as mine, min(r.created_at) as first_at
        from public.reactions r
        where ids.visible
          and r.post_id = ids.pid
          and not exists (select 1 from blocked bl where bl.user_id = r.user_id)
        group by r.kind
      ) x
    ), '[]'::jsonb),
    (
      select count(*)::int
      from public.comments c
      where ids.visible
        and c.post_id = ids.pid
        and c.deleted_at is null
        and not exists (select 1 from blocked bl where bl.user_id = c.user_id)
    ),
    (
      select jsonb_build_object('id', c.id, 'user_id', c.user_id, 'text', c.text, 'created_at', c.created_at)
      from public.comments c
      where ids.visible
        and c.post_id = ids.pid
        and c.deleted_at is null
        and not exists (select 1 from blocked bl where bl.user_id = c.user_id)
      order by c.created_at desc, c.id desc
      limit 1
    ),
    (
      select count(distinct r.user_id)::int
      from public.reactions r
      where ids.visible
        and r.post_id = ids.pid
        and not exists (select 1 from blocked bl where bl.user_id = r.user_id)
    ),
    coalesce((
      with cs as (
        select c.id, c.user_id, c.text, c.created_at,
          (
            select count(*)::int
            from public.comment_reactions cr
            where cr.comment_id = c.id
              and not exists (select 1 from blocked bl where bl.user_id = cr.user_id)
          ) as hearts,
          row_number() over (order by c.created_at desc, c.id desc) as recency
        from public.comments c
        where ids.visible
          and c.post_id = ids.pid
          and c.deleted_at is null
          and not exists (select 1 from blocked bl where bl.user_id = c.user_id)
      ),
      top as (
        select cs.id from cs
        where cs.recency > 1 and cs.hearts >= 2
        order by cs.hearts desc, cs.created_at desc, cs.id desc
        limit 1
      ),
      picked as (
        select cs.* from cs
        where cs.recency = 1
          or cs.id = (select top.id from top)
          or (cs.recency = 2 and not exists (select 1 from top))
      )
      select jsonb_agg(
        jsonb_build_object(
          'id', p.id,
          'text', p.text,
          'created_at', p.created_at,
          'hearts', p.hearts,
          'level', case
            when p.user_id is null then 'gone'
            when p.user_id = (select uid from me) then 'self'
            when i.display_name is not null then 'named'
            else 'anonymous'
          end,
          'display_name', i.display_name
        )
        order by p.created_at, p.id
      )
      from picked p
      left join public.user_identities i on i.user_id = p.user_id
    ), '[]'::jsonb)
  from ids
  order by ids.ord;
$$;

--
-- Name: prompt_card(text, boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.prompt_card(p_kind text, p_asked boolean DEFAULT false) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_uid uuid := private.require_active_user();
  v_state jsonb;
  v_invite jsonb;
  v_next jsonb;
begin
  if p_kind is null or p_kind not in ('install', 'push') then
    raise exception 'invalid_kind';
  end if;
  -- 先不鎖：大多數時候狀態不會變（同 invite_card，2-79）
  select s.prompt_cards, s.invite_card into v_state, v_invite from public.user_settings s where s.user_id = v_uid;
  if not found then
    return jsonb_build_object('show', false, 'expired', false);
  end if;
  v_next := private.prompt_card_next(v_uid, v_state, v_invite, p_kind, p_asked);
  if v_next->'state' is distinct from v_state then
    select s.prompt_cards, s.invite_card into v_state, v_invite from public.user_settings s where s.user_id = v_uid for update;
    v_next := private.prompt_card_next(v_uid, v_state, v_invite, p_kind, p_asked);
    update public.user_settings s set prompt_cards = v_next->'state'
     where s.user_id = v_uid and s.prompt_cards is distinct from v_next->'state';
  end if;
  return v_next - 'state';
end;
$$;

--
-- Name: public_cook(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.public_cook(p_token text) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select jsonb_build_object(
    'title', c.title,
    'subtitle', c.subtitle,
    'cooked_on', c.cooked_on,
    'body', c.body,
    'author_name', i.display_name,
    'author_avatar_path', (
      select p.thumb_path from public.photos p
      where p.owner_type = 'avatar' and p.user_id = x.user_id
      limit 1
    ),
    'photos', coalesce((
      select jsonb_agg(jsonb_build_object('path', p.feed_path, 'width', p.width, 'height', p.height) order by p.sort_order, p.id)
      from public.photos p
      where p.owner_type = 'cook' and p.owner_id = c.id
    ), '[]'::jsonb),
    'references', coalesce((
      select jsonb_agg(jsonb_build_object(
        'url', a.url, 'kind', a.kind, 'title', a.title, 'thumbnail_url', a.thumbnail_url,
        'site_name', a.site_name, 'domain', a.domain, 'embeddable', a.embeddable
      ) order by s.created_at, s.id)
      from public.cook_sources s
      join public.ancestors a on a.id = s.ancestor_id
      where s.cook_id = c.id and s.kind = 'ancestor'
    ), '[]'::jsonb),
    -- 接著朋友的紀錄做的：只說「有」。接著自己之前的不算；來源的作者刪了帳號（空的）仍然是朋友的
    'continues_friend', exists (
      select 1 from public.cook_sources s
      join public.cooks o on o.id = s.source_cook_id
      where s.cook_id = c.id and s.kind in ('continue', 'adopt') and o.user_id is distinct from c.user_id
    ),
    -- 數字和作者在 App 裡看到的一樣：和作者有封鎖關係的不算
    'reactor_count', (
      select count(distinct r.user_id)::int from public.reactions r
      where r.post_id = c.id and not private.is_blocked(c.user_id, r.user_id)
    ),
    'comment_count', (
      select count(*)::int from public.comments m
      where m.post_id = c.id and m.deleted_at is null and not private.is_blocked(c.user_id, m.user_id)
    )
  )
  from private.public_share_cook(p_token) x
  join public.cooks c on c.id = x.cook_id
  join public.user_identities i on i.user_id = x.user_id;
$$;

--
-- Name: public_cook_og(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.public_cook_og(p_token text) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select jsonb_build_object(
    'title', c.title,
    'subtitle', c.subtitle,
    'body', c.body,
    'author_name', i.display_name,
    'image_id', x.og_image_id,
    'image_path', x.user_id::text || '/' || x.og_image_id::text || '.jpg'
  )
  from private.public_share_cook(p_token) x
  join public.cooks c on c.id = x.cook_id
  join public.user_identities i on i.user_id = x.user_id;
$$;

--
-- Name: publish_cook(uuid, timestamp with time zone, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.publish_cook(p_id uuid, p_expected_updated_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_photos jsonb DEFAULT NULL::jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
  v_cook public.cooks;
  v_version public.versions;
  v_missing text[] := '{}';
  v_photos integer;
  v_max integer;
  v_first boolean;
  v_dish text;
  v_matched_by text;
  v_base public.versions;
  v_cont public.cook_sources;
  v_venue uuid;
  v_wish public.wishes;
  v_wish_first boolean := false;
  v_continued boolean := false;
  v_moment jsonb;
begin
  select * into v_cook from public.cooks c where c.id = p_id and c.user_id = v_user for update;
  if not found then
    raise exception 'cook_not_found' using errcode = 'P0002';
  end if;
  if v_cook.status = 'published' then
    return to_jsonb(v_cook) || jsonb_build_object('moment', null);
  end if;
  if p_expected_updated_at is not null and v_cook.updated_at <> p_expected_updated_at then
    raise exception 'cook_conflict' using errcode = 'P0001';
  end if;

  -- 編輯過的照片已經輸出成新的照片：換照片與發佈在同一個交易裡（後面失敗就整個復原）
  p_photos := nullif(p_photos, 'null'::jsonb);
  if p_photos is not null then
    perform private.assert_json_matches('photos', '{
      "type": "array", "maxItems": 50,
      "items": {
        "type": "object", "required": ["id", "width", "height"], "additionalProperties": false,
        "properties": {
          "id": { "type": "string" },
          "width": { "type": "integer", "minimum": 1, "maximum": 4000 },
          "height": { "type": "integer", "minimum": 1, "maximum": 4000 },
          "caption": { "type": ["string", "null"] },
          "taken_at": { "type": ["string", "null"] }
        }
      }
    }', p_photos);
    perform private.apply_cook_photos(v_user, p_id, p_photos);
  end if;

  select count(*) into v_photos from public.photos p where p.owner_type = 'cook' and p.owner_id = p_id;
  select c.max_photos_per_cook into v_max from public.app_config c;
  if btrim(v_cook.title) = '' then v_missing := array_append(v_missing, 'title'); end if;
  if v_cook.version_id is null then v_missing := array_append(v_missing, 'version'); end if;
  if v_photos < 1 or v_photos > v_max then v_missing := array_append(v_missing, 'photos'); end if;
  if cardinality(v_missing) > 0 then
    raise exception 'cook_incomplete' using errcode = '23514', detail = array_to_string(v_missing, ',');
  end if;
  -- 還有沒套用的編輯、或照片比例不符（舊版 App 打開選過比例或編輯過的草稿時會遇到）
  if private.cook_photos_pending(p_id) then
    raise exception 'photo_edits_pending' using errcode = '23514';
  end if;

  select * into v_version from public.versions v where v.id = v_cook.version_id for update;
  v_first := not exists (
    select 1 from public.cooks c where c.version_id = v_cook.version_id and c.status = 'published' and c.id <> p_id
  );

  -- 接著做：草稿放著的時候朋友的紀錄被刪掉、或變得看不到的拿掉（不擋發佈）
  select * into v_cont from public.cook_sources s where s.cook_id = p_id and s.kind = 'continue';
  if found and not exists (
    select 1 from public.cooks u
    where u.id = v_cont.source_cook_id and u.status = 'published' and u.deleted_at is null and u.purged_at is null
      and u.user_id is not null and u.user_id <> v_user and private.can_view_cook(v_user, u.id)
  ) then
    delete from public.cook_sources s where s.id = v_cont.id;
    v_cont := null;
  end if;
  if v_cont.id is not null then
    if v_first then
      select u.user_id into v_venue from public.cooks u where u.id = v_cont.source_cook_id;
    else
      -- 這個版本已經有紀錄：接著做只有版本的第一筆有，朋友的那筆記成收下
      update public.cook_sources s set kind = 'adopt' where s.id = v_cont.id;
    end if;
  end if;

  if v_first then
    if v_version.dish_id is not null then
      v_dish := v_version.dish_id;
      v_matched_by := v_version.dish_matched_by;
    elsif v_version.branched_from_version_id is not null then
      select * into v_base from public.versions b where b.id = v_version.branched_from_version_id;
      v_dish := v_base.dish_id;
      v_matched_by := v_base.dish_matched_by;
    else
      -- 菜名和字典完全相同；對不到再看結尾（背景整理可以改得更準）
      v_dish := private.match_dish(v_cook.title);
      v_matched_by := case when v_dish is not null then 'dictionary' end;
      if v_dish is null then
        v_dish := private.match_dish_suffix(v_cook.title);
        v_matched_by := case when v_dish is not null then 'suffix' end;
      end if;
    end if;
    -- 場地：接著做的那筆紀錄的作者；沒有接著做就是自己
    update public.versions v set
      dish_id = v_dish,
      dish_matched_by = v_matched_by,
      continued_from_cook_id = case when v_cont.id is not null then v_cont.source_cook_id else v.continued_from_cook_id end,
      venue_user_id = case when v_cont.id is not null then v_venue else coalesce(v.venue_user_id, v_user) end
    where v.id = v_version.id;
  end if;

  -- 「用了」：草稿放著的時候來源被刪掉、或變得看不到的拿掉，剩下的整份再檢查一次
  delete from public.cook_sources s
    where s.cook_id = p_id and s.kind = 'uses'
      and not exists (
        select 1 from public.cooks u
        where u.id = s.source_cook_id and u.status = 'published' and u.deleted_at is null and u.purged_at is null
          and (u.user_id = v_user or private.can_view_cook(v_user, u.id)));
  perform private.check_cook_uses(p_id);

  -- 做菜的時刻：要在改成已發佈、標記想做之前判斷「以前有沒有過」
  if v_cook.wish_id is not null then
    -- 鎖住那則想做：兩份草稿同時發佈，只有一份算第一次
    select * into v_wish from public.wishes w
      where w.id = v_cook.wish_id and w.user_id = v_user and w.deleted_at is null
      for update;
    -- 每則想做各一次：以前發佈過的紀錄刪掉了也算做過
    v_wish_first := v_wish.id is not null and v_wish.cooked_cook_id is null and not exists (
      select 1 from public.cooks c where c.wish_id = v_wish.id and c.status = 'published' and c.id <> p_id);
  end if;
  -- 每一次接著朋友做都算（發佈後記成 continue 或 adopt 都一樣）
  v_continued := v_cont.id is not null;

  update public.cooks c set status = 'published', published_at = now() where c.id = p_id;

  -- 請朋友來看：發佈時才通知（要在 status 改成已發佈、posts 建好之後）
  perform private.send_look_invites(p_id);

  if v_cook.wish_id is not null then
    update public.wishes w set cooked_cook_id = p_id
      where w.id = v_cook.wish_id and w.user_id = v_user and w.deleted_at is null;
  end if;

  perform private.enqueue_organize_cook(p_id, interval '0');

  -- 一次只播一種：接著朋友做 ＞ 想做做到了 ＞ 同一道菜做第二次
  -- （接著朋友做時，想做照樣標成做過了，只是不播想做做到了的翻面）
  v_moment := case
    when v_continued then private.continued_moment(v_user, v_cont.source_cook_id)
    when v_wish_first then private.wish_done_moment(v_user, v_wish.id)
    else private.second_time_moment(p_id)
  end;

  select * into v_cook from public.cooks c where c.id = p_id;
  return to_jsonb(v_cook) || jsonb_build_object('moment', v_moment);
end;
$$;

--
-- Name: push_prepare(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.push_prepare(p_notification_id uuid) RETURNS jsonb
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

--
-- Name: push_prepare_seasonal(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.push_prepare_seasonal(p_card_id uuid) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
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

--
-- Name: push_report(jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.push_report(p_results jsonb) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  r record;
begin
  for r in select (e ->> 'id')::uuid as id, e ->> 'status' as status from jsonb_array_elements(p_results) e loop
    if r.status = 'ok' then
      update public.push_subscriptions s set last_success_at = now(), failure_count = 0 where s.id = r.id;
    elsif r.status = 'gone' then
      delete from public.push_subscriptions s where s.id = r.id;
    elsif r.status = 'failed' then
      update public.push_subscriptions s set failure_count = s.failure_count + 1 where s.id = r.id;
      delete from public.push_subscriptions s where s.id = r.id and s.failure_count >= 5;
    end if;
  end loop;
end;
$$;

--
-- Name: rate_check(uuid, text, integer, integer, timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.rate_check(p_user uuid, p_scope text, p_per_minute integer, p_per_hour integer, p_now timestamp with time zone DEFAULT now()) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_hour_bucket text;
  v_minute_bucket text;
  v_hour_start timestamptz := date_trunc('hour', p_now);
  v_minute_start timestamptz := date_trunc('minute', p_now);
  v_count integer;
begin
  if p_scope = 'link' then
    v_hour_bucket := 'link_hour';
    v_minute_bucket := 'link_minute';
  else
    raise exception 'invalid_scope' using errcode = '22023';
  end if;
  if p_per_minute is null or p_per_hour is null or p_per_minute < 1 or p_per_hour < p_per_minute then
    raise exception 'invalid_limits' using errcode = '22023';
  end if;

  -- 停用的帳號不能用（帳號狀態只有後端讀得到，所以在這裡一起檢查）
  if not exists (select 1 from public.user_profiles up where up.user_id = p_user and up.status = 'active') then
    raise exception 'inactive_user' using errcode = '42501';
  end if;

  insert into public.ai_rate_counters as rc (user_id, bucket, window_start, count)
    values (p_user, v_hour_bucket, v_hour_start, 1)
    on conflict (user_id, bucket, window_start) do update set count = rc.count + 1
      where rc.count < p_per_hour
    returning rc.count into v_count;
  if v_count is null then
    update public.ai_rate_counters rc set blocked = rc.blocked + 1
      where rc.user_id = p_user and rc.bucket = v_hour_bucket and rc.window_start = v_hour_start;
    return false;
  end if;

  v_count := null;
  insert into public.ai_rate_counters as rc (user_id, bucket, window_start, count)
    values (p_user, v_minute_bucket, v_minute_start, 1)
    on conflict (user_id, bucket, window_start) do update set count = rc.count + 1
      where rc.count < p_per_minute
    returning rc.count into v_count;
  if v_count is null then
    update public.ai_rate_counters rc set count = rc.count - 1, blocked = rc.blocked + 1
      where rc.user_id = p_user and rc.bucket = v_hour_bucket and rc.window_start = v_hour_start;
    return false;
  end if;
  return true;
end;
$$;

--
-- Name: redeem_invite_code(text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.redeem_invite_code(p_source_hash text, p_code_hash text) RETURNS TABLE(result text, invite_id uuid, token text, locked_until timestamp with time zone)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_attempt public.invite_code_attempts;
  v_invite_id uuid;
  v_token text;
  v_count integer;
begin
  insert into public.invite_code_attempts (source_hash) values (p_source_hash) on conflict do nothing;
  select * into v_attempt from public.invite_code_attempts a where a.source_hash = p_source_hash for update;

  if v_attempt.locked_until is not null and v_attempt.locked_until > now() then
    return query select 'locked'::text, null::uuid, null::text, v_attempt.locked_until;
    return;
  end if;

  select i.id, i.token into v_invite_id, v_token
    from public.invites i
    where i.code_hash = p_code_hash and i.code_expires_at > now()
      and i.status = 'pending' and i.expires_at > now()
    for update;
  if found then
    update public.invites i set code_hash = null, code_expires_at = null where i.id = v_invite_id;
    return query select 'ok'::text, v_invite_id, v_token, null::timestamptz;
    return;
  end if;

  -- 上一輪的失敗超過 15 分鐘就重新計
  v_count := case
    when v_attempt.last_failed_at is null or v_attempt.last_failed_at < now() - interval '15 minutes' then 1
    else v_attempt.failed_count + 1
  end;
  update public.invite_code_attempts a
    set failed_count = v_count,
        last_failed_at = now(),
        locked_until = case when v_count >= 5 then now() + interval '15 minutes' end
    where a.source_hash = p_source_hash
    returning a.locked_until into v_attempt.locked_until;
  return query select
    case when v_attempt.locked_until is not null then 'locked' else 'invalid' end,
    null::uuid, null::text, v_attempt.locked_until;
end;
$$;

--
-- Name: regenerate_friend_code(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.regenerate_friend_code() RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
  v_code text;
  v_try integer := 0;
begin
  loop
    v_try := v_try + 1;
    if v_try > 20 then
      raise exception 'friend_code_unavailable' using errcode = 'P0001';
    end if;
    v_code := private.new_friend_code();
    begin
      insert into public.friend_codes (user_id, code) values (v_user, v_code)
        on conflict (user_id) do update set code = excluded.code;
      return v_code;
    exception when unique_violation then
      null;
    end;
  end loop;
end;
$$;

--
-- Name: release_background_jobs(uuid[], integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.release_background_jobs(p_ids uuid[], p_delay_seconds integer DEFAULT 0) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO ''
    AS $$
  update public.background_jobs
     set status = 'pending', attempts = greatest(attempts - 1, 0), locked_at = null,
         run_after = now() + make_interval(secs => greatest(p_delay_seconds, 0))
   where id = any (p_ids) and status = 'running';
$$;

--
-- Name: remove_friend(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.remove_friend(p_friend_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
begin
  delete from public.friendships f
    where f.status = 'accepted'
      and f.user_low_id = least(v_user, p_friend_id) and f.user_high_id = greatest(v_user, p_friend_id);
  if not found then
    raise exception 'not_friends' using errcode = 'P0002';
  end if;
  delete from public.friend_preferences p
    where (p.user_id = v_user and p.friend_id = p_friend_id)
       or (p.user_id = p_friend_id and p.friend_id = v_user);
end;
$$;

--
-- Name: rename_wish_collection(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.rename_wish_collection(p_id uuid, p_name text) RETURNS public.wish_collections
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
  v_row public.wish_collections;
  v_name text := private.clean_wish_collection_name(p_name);
begin
  begin
    update public.wish_collections c set name = v_name
      where c.id = p_id and c.user_id = v_user and c.deleted_at is null
      returning * into v_row;
  exception when unique_violation then
    raise exception 'collection_name_taken' using errcode = '23505';
  end;
  if not found then
    raise exception 'collection_not_found' using errcode = 'P0002';
  end if;
  return v_row;
end;
$$;

--
-- Name: request_calendar_dataset(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.request_calendar_dataset() RETURNS bigint
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select net.http_get(url := 'https://data.gov.tw/api/v2/rest/dataset/14718', timeout_milliseconds := 20000);
$$;

--
-- Name: respond_friend_request(uuid, boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.respond_friend_request(p_friendship_id uuid, p_accept boolean) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
  v_row public.friendships;
begin
  if p_accept is null then
    raise exception 'invalid_argument' using errcode = '22023';
  end if;
  select * into v_row from public.friendships f
    where f.id = p_friendship_id and f.status = 'pending'
      and f.requested_by <> v_user and v_user in (f.user_low_id, f.user_high_id)
    for update;
  if not found or private.is_blocked(v_user, v_row.requested_by) then
    return 'gone';
  end if;
  if p_accept then
    update public.friendships f set status = 'accepted', accepted_at = now() where f.id = v_row.id;
    return 'accepted';
  end if;
  delete from public.friendships f where f.id = v_row.id;
  -- 不讓送的人知道被刪除：他的「送出的邀請」再顯示 30 天
  insert into public.friend_request_waiting (requester_id, target_id, requested_at, expires_at)
    values (v_row.requested_by, v_user, v_row.created_at, now() + interval '30 days')
    on conflict (requester_id, target_id) do update
      set requested_at = excluded.requested_at, expires_at = excluded.expires_at;
  if v_row.via = 'suggestion' then
    insert into public.friend_request_declines (requester_id, target_id)
      values (v_row.requested_by, v_user)
      on conflict (requester_id, target_id) do update set declined_at = now();
  end if;
  return 'declined';
end;
$$;

--
-- Name: cooks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.cooks (
    id uuid NOT NULL,
    user_id uuid,
    version_id uuid,
    title text DEFAULT ''::text NOT NULL,
    body text,
    cooked_on date NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    visibility text DEFAULT 'friends'::text NOT NULL,
    distance text,
    published_at timestamp with time zone,
    edited_at timestamp with time zone,
    purged_at timestamp with time zone,
    deleted_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    wish_id uuid,
    subtitle text,
    not_same_dish_key text,
    photo_ratio text,
    CONSTRAINT cooks_check CHECK (((status = 'published'::text) = (published_at IS NOT NULL))),
    CONSTRAINT cooks_check1 CHECK (((status = 'draft'::text) OR (version_id IS NOT NULL))),
    CONSTRAINT cooks_check2 CHECK (((status = 'draft'::text) OR (purged_at IS NOT NULL) OR (btrim(title) <> ''::text))),
    CONSTRAINT cooks_check3 CHECK (((purged_at IS NULL) OR ((title = ''::text) AND (body IS NULL)))),
    CONSTRAINT cooks_distance_check CHECK ((distance = ANY (ARRAY['same'::text, 'tweak'::text, 'major'::text, 'remix'::text]))),
    CONSTRAINT cooks_id_check CHECK (private.is_uuid_v7(id)),
    CONSTRAINT cooks_not_same_dish_key_check CHECK (((not_same_dish_key IS NULL) OR (char_length(not_same_dish_key) <= 64))),
    CONSTRAINT cooks_occasion_check CHECK (((subtitle IS NULL) OR (btrim(subtitle) <> ''::text))),
    CONSTRAINT cooks_photo_ratio_check CHECK (((photo_ratio IS NULL) OR (photo_ratio = ANY (ARRAY['tall'::text, 'square'::text, 'wide'::text])))),
    CONSTRAINT cooks_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'published'::text]))),
    CONSTRAINT cooks_visibility_check CHECK ((visibility = ANY (ARRAY['friends'::text, 'private'::text])))
);

--
-- Name: restore_cook(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.restore_cook(p_id uuid) RETURNS public.cooks
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
  v_cook public.cooks;
begin
  select * into v_cook from public.cooks c where c.id = p_id and c.user_id = v_user for update;
  if not found then
    raise exception 'cook_not_found' using errcode = 'P0002';
  end if;
  if v_cook.deleted_at is null then
    return v_cook;
  end if;
  if v_cook.purged_at is not null
     or v_cook.deleted_at < now() - make_interval(days => (select a.soft_delete_retention_days from public.app_config a)) then
    raise exception 'cook_not_restorable' using errcode = '23514';
  end if;
  update public.cooks c set deleted_at = null where c.id = p_id returning * into v_cook;
  return v_cook;
end;
$$;

--
-- Name: restore_wish(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.restore_wish(p_id uuid) RETURNS public.wishes
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
  v_wish public.wishes;
begin
  select * into v_wish from public.wishes w where w.id = p_id and w.user_id = v_user for update;
  if not found then
    raise exception 'wish_not_found' using errcode = 'P0002';
  end if;
  if v_wish.deleted_at is null then
    return v_wish;
  end if;
  if v_wish.deleted_at < now() - make_interval(days => (select a.soft_delete_retention_days from public.app_config a)) then
    raise exception 'wish_not_restorable' using errcode = '23514';
  end if;
  update public.wishes w set deleted_at = null where w.id = p_id returning * into v_wish;
  return v_wish;
end;
$$;

--
-- Name: restore_wish_collection(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.restore_wish_collection(p_id uuid) RETURNS public.wish_collections
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
  v_row public.wish_collections;
begin
  select * into v_row from public.wish_collections c where c.id = p_id and c.user_id = v_user for update;
  if not found then
    raise exception 'collection_not_found' using errcode = 'P0002';
  end if;
  if v_row.deleted_at is null then
    return v_row;
  end if;
  if v_row.deleted_at < now() - make_interval(days => (select a.soft_delete_retention_days from public.app_config a)) then
    raise exception 'collection_not_restorable' using errcode = '23514';
  end if;
  begin
    update public.wish_collections c set deleted_at = null where c.id = p_id returning * into v_row;
  exception when unique_violation then
    raise exception 'collection_name_taken' using errcode = '23505';
  end;
  return v_row;
end;
$$;

--
-- Name: revoke_invite(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.revoke_invite(p_invite_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if not private.is_active_user() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  update public.invites i set status = 'revoked', token = null, code_hash = null, code_expires_at = null
    where i.id = p_invite_id and i.invited_by = (select auth.uid()) and i.status = 'pending';
  if not found then
    raise exception 'invite_not_usable' using errcode = 'P0001';
  end if;
end;
$$;

--
-- Name: save_calendar_days(jsonb, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.save_calendar_days(p_days jsonb, p_job uuid DEFAULT NULL::uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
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

--
-- Name: save_cook(uuid, timestamp with time zone, jsonb, jsonb, jsonb, jsonb, uuid[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.save_cook(p_id uuid, p_expected_updated_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_fields jsonb DEFAULT '{}'::jsonb, p_version jsonb DEFAULT NULL::jsonb, p_photos jsonb DEFAULT NULL::jsonb, p_sources jsonb DEFAULT NULL::jsonb, p_look_invites uuid[] DEFAULT NULL::uuid[]) RETURNS public.cooks
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
declare
  v_user uuid := private.require_active_user();
  v_cook public.cooks;
  v_found boolean;
  v_version_id uuid;
  v_title text;
  v_default_on date;
  v_default_visibility text;
  v_wish uuid;
  v_not_same text;
begin
  p_fields := coalesce(nullif(p_fields, 'null'::jsonb), '{}');
  p_version := nullif(p_version, 'null'::jsonb);
  p_photos := nullif(p_photos, 'null'::jsonb);
  p_sources := nullif(p_sources, 'null'::jsonb);

  perform private.assert_json_matches('fields', '{
    "type": "object", "additionalProperties": false,
    "properties": {
      "title": { "type": ["string", "null"] },
      "subtitle": { "type": ["string", "null"] },
      "body": { "type": ["string", "null"] },
      "cooked_on": { "type": "string", "pattern": "^[0-9]{4}-[0-9]{2}-[0-9]{2}$" },
      "visibility": { "enum": ["friends", "private"] },
      "distance": { "enum": ["same", "tweak", "major", "remix", null] },
      "wish_id": { "type": ["string", "null"] },
      "not_same_dish_key": { "type": ["string", "null"] },
      "photo_ratio": { "enum": ["tall", "square", "wide", null] }
    }
  }', p_fields);
  if p_version is not null then
    perform private.assert_json_matches('version', '{
      "type": "object", "required": ["id"], "additionalProperties": false,
      "properties": {
        "id": { "type": "string" }, "new": { "type": "boolean" },
        "label": { "type": ["string", "null"] }, "branched_from": { "type": ["string", "null"] }
      }
    }', p_version);
  end if;
  if p_photos is not null then
    perform private.assert_json_matches('photos', '{
      "type": "array", "maxItems": 50,
      "items": {
        "type": "object", "required": ["id", "width", "height"], "additionalProperties": false,
        "properties": {
          "id": { "type": "string" },
          "width": { "type": "integer", "minimum": 1, "maximum": 4000 },
          "height": { "type": "integer", "minimum": 1, "maximum": 4000 },
          "caption": { "type": ["string", "null"] },
          "taken_at": { "type": ["string", "null"] },
          "edit": { "type": ["object", "null"] }
        }
      }
    }', p_photos);
    -- edit 的格式（調色與裁切的參數）；不合格式一律回 invalid_argument: photos
    if exists (
      select 1 from jsonb_array_elements(p_photos) x
      where x ? 'edit' and jsonb_typeof(x -> 'edit') = 'object'
        and not extensions.jsonb_matches_schema(private.photo_edit_schema(), x -> 'edit')
    ) then
      raise exception 'invalid_argument: photos' using errcode = '22023', detail = 'edit';
    end if;
  end if;
  if p_sources is not null then
    perform private.assert_json_matches('sources', '{
      "type": "array", "maxItems": 20,
      "items": {
        "type": "object", "required": ["kind"], "additionalProperties": false,
        "properties": {
          "kind": { "type": "string" }, "ancestor_id": { "type": "string" },
          "source_cook_id": { "type": "string" }, "try_later_id": { "type": ["string", "null"] }
        }
      }
    }', p_sources);
  end if;

  -- 從哪一筆想做開始的：帶 null 是清掉，沒帶是不動
  v_wish := nullif(p_fields ->> 'wish_id', '')::uuid;

  -- 草稿上回答「不是這道菜」的那道菜：空字串存成 null，帶 null 是清掉，沒帶是不動；最多 64 字
  v_not_same := nullif(btrim(p_fields ->> 'not_same_dish_key'), '');
  if v_not_same is not null and char_length(v_not_same) > 64 then
    raise exception 'invalid_argument: not_same_dish_key' using errcode = '22023';
  end if;

  select * into v_cook from public.cooks c where c.id = p_id for update;
  v_found := found;

  if v_found then
    -- 別人的紀錄與不存在一樣回覆，不洩漏它存在
    if v_cook.user_id is distinct from v_user then
      raise exception 'cook_not_found' using errcode = 'P0002';
    end if;
    if v_cook.status <> 'draft' then
      raise exception 'cook_not_draft' using errcode = '23514', hint = '發佈後的修改請用 update_cook';
    end if;
    if p_expected_updated_at is null then
      if v_cook.updated_at <> v_cook.created_at then
        raise exception 'cook_conflict' using errcode = 'P0001';
      end if;
    elsif v_cook.updated_at <> p_expected_updated_at then
      raise exception 'cook_conflict' using errcode = 'P0001';
    end if;
  elsif p_expected_updated_at is not null then
    raise exception 'cook_not_found' using errcode = 'P0002';
  end if;

  -- 只能指向自己、沒刪除的想做；別人的與不存在一樣回覆
  if v_wish is not null and not exists (
    select 1 from public.wishes w where w.id = v_wish and w.user_id = v_user and w.deleted_at is null
  ) then
    raise exception 'wish_not_found' using errcode = 'P0002';
  end if;

  if p_version is not null then
    v_version_id := private.resolve_cook_version(v_user, p_version);
  else
    v_version_id := v_cook.version_id;
  end if;

  v_title := case when p_fields ? 'title'
    then btrim(regexp_replace(coalesce(p_fields ->> 'title', ''), '\s*[\r\n]+\s*', ' ', 'g'))
    else v_cook.title end;

  if not v_found then
    -- 沒帶的欄位用預設：日期是使用者時區的今天、誰看得到讀設定
    select (now() at time zone s.timezone)::date, s.default_visibility into v_default_on, v_default_visibility
      from public.user_settings s where s.user_id = v_user;
    insert into public.cooks (id, user_id, version_id, title, subtitle, body, cooked_on, visibility, distance, wish_id, not_same_dish_key, photo_ratio)
      values (
        p_id, v_user, v_version_id, coalesce(v_title, ''),
        private.clean_subtitle(p_fields ->> 'subtitle'),
        nullif(btrim(p_fields ->> 'body'), ''),
        coalesce((p_fields ->> 'cooked_on')::date, v_default_on, (now() at time zone 'Asia/Taipei')::date),
        coalesce(p_fields ->> 'visibility', v_default_visibility, 'friends'),
        p_fields ->> 'distance',
        v_wish,
        v_not_same,
        p_fields ->> 'photo_ratio'
      );
  else
    update public.cooks c set
      version_id = v_version_id,
      title = v_title,
      subtitle = case when p_fields ? 'subtitle' then private.clean_subtitle(p_fields ->> 'subtitle') else c.subtitle end,
      body = case when p_fields ? 'body' then nullif(btrim(p_fields ->> 'body'), '') else c.body end,
      cooked_on = coalesce((p_fields ->> 'cooked_on')::date, c.cooked_on),
      visibility = coalesce(p_fields ->> 'visibility', c.visibility),
      distance = case when p_fields ? 'distance' then p_fields ->> 'distance' else c.distance end,
      wish_id = case when p_fields ? 'wish_id' then v_wish else c.wish_id end,
      not_same_dish_key = case when p_fields ? 'not_same_dish_key' then v_not_same else c.not_same_dish_key end,
      photo_ratio = case when p_fields ? 'photo_ratio' then p_fields ->> 'photo_ratio' else c.photo_ratio end
    where c.id = p_id;
  end if;

  if p_photos is not null then
    perform private.apply_cook_photos(v_user, p_id, p_photos);
  end if;
  if p_sources is not null then
    perform private.apply_cook_sources(p_id, p_sources);
  end if;
  -- 「用了」：來源或日期有動時，整份再檢查一次（不晚於這一筆、最多 5 個）
  if p_sources is not null or p_fields ? 'cooked_on' then
    perform private.check_cook_uses(p_id);
  end if;

  -- 請朋友來看（02 K）：完整清單，null 是不動。只能是好友；只有自己看的一律清空
  if (select c.visibility from public.cooks c where c.id = p_id) = 'private' then
    delete from public.cook_look_invites i where i.cook_id = p_id;
  elsif p_look_invites is not null then
    if exists (select 1 from unnest(p_look_invites) u where u is null or not private.is_friend(v_user, u)) then
      raise exception 'invalid_argument: look_invites' using errcode = '22023';
    end if;
    delete from public.cook_look_invites i where i.cook_id = p_id and i.invitee_id <> all (p_look_invites);
    insert into public.cook_look_invites (cook_id, invitee_id)
      select p_id, u from unnest(p_look_invites) u
      on conflict (cook_id, invitee_id) do nothing;
  end if;

  -- 草稿換了版本：原本空的新版本一起刪
  if v_found and v_cook.version_id is not null and v_cook.version_id is distinct from v_version_id then
    perform private.drop_version_if_empty(v_cook.version_id);
  end if;

  select * into v_cook from public.cooks c where c.id = p_id;
  return v_cook;
end;
$_$;

--
-- Name: seasonal_card_months(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.seasonal_card_months() RETURNS TABLE(id uuid, year integer, month integer)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform private.require_active_user();
  return query
  select c.id, c.year::integer, c.month::integer from public.seasonal_cards c
  where c.status = 'published'
  order by c.year desc, c.month desc;
end;
$$;

--
-- Name: seasonal_card_page(integer, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.seasonal_card_page(p_year integer, p_month integer) RETURNS TABLE(post_id uuid, year integer, month integer, title text, body text, published_at timestamp with time zone, days jsonb, holidays jsonb, long_weekends jsonb, has_prev boolean, has_next boolean, links jsonb)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_card public.seasonal_cards;
  v_first date;
  v_last date;
begin
  perform private.require_active_user();
  select * into v_card from public.seasonal_cards c
    where c.year = p_year and c.month = p_month and c.status = 'published';
  if not found then
    return;
  end if;
  v_first := make_date(v_card.year, v_card.month, 1);
  v_last := (v_first + interval '1 month')::date - 1;

  return query
  select
    v_card.id, v_card.year::integer, v_card.month::integer, v_card.title, v_card.body, v_card.published_at,
    coalesce((
      select jsonb_agg(jsonb_build_object(
          'date', d.date, 'solar_term', d.solar_term, 'solar_term_at', d.solar_term_at,
          'lunar_month', d.lunar_month, 'lunar_day', d.lunar_day, 'lunar_leap', d.lunar_leap,
          'day_off', d.day_off, 'note', d.note) order by d.date)
      from public.calendar_days d where d.date between v_first and v_last
    ), '[]'::jsonb),
    coalesce((
      select jsonb_agg(jsonb_build_object('id', h.holiday_id, 'date', h.date, 'solar_term_at', h.solar_term_at) order by h.date, h.holiday_id)
      from private.calendar_holidays(v_first, v_last) h
    ), '[]'::jsonb),
    coalesce((
      select jsonb_agg(jsonb_build_object('start', w.start_date, 'end', w.end_date, 'notes', to_jsonb(w.notes)) order by w.start_date)
      from private.calendar_long_weekends(v_first, v_last) w
    ), '[]'::jsonb),
    exists (
      select 1 from public.seasonal_cards c where c.status = 'published'
        and make_date(c.year, c.month, 1) = (v_first - interval '1 month')::date),
    exists (
      select 1 from public.seasonal_cards c where c.status = 'published'
        and make_date(c.year, c.month, 1) = (v_first + interval '1 month')::date),
    coalesce((
      select jsonb_agg(jsonb_build_object(
          'item_name', l.item_name, 'title', l.title, 'url', l.url, 'source', l.source, 'published_month', l.published_month)
          order by l.item_name, l.n)
      from (
        select k.*, row_number() over (partition by k.item_name order by k.position, k.id) as n
        from public.seasonal_links k
        where k.year = v_card.year and k.month = v_card.month and k.hidden_at is null
      ) l
      where l.n <= 3
    ), '[]'::jsonb);
end;
$$;

--
-- Name: seasonal_draft_context(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.seasonal_draft_context(p_job uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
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
    'greeting', private.seasonal_greeting(v_month),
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

--
-- Name: seasonal_links_context(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.seasonal_links_context(p_job uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_payload jsonb;
  v_year integer;
  v_month integer;
  v_prev date;
  v_item jsonb;
begin
  select j.payload into v_payload from public.background_jobs j
    where j.id = p_job and j.kind = 'seasonal_links' and j.status = 'running';
  if not found then
    raise exception 'job_not_running' using errcode = 'P0002';
  end if;
  v_year := (v_payload ->> 'year')::integer;
  v_month := (v_payload ->> 'month')::integer;
  v_prev := (make_date(v_year, v_month, 1) - interval '1 month')::date;
  select x into v_item
  from public.dict_calendar c, jsonb_array_elements(c.data -> 'items') x
  where x ->> 'name' = v_payload ->> 'item' and x -> 'months' @> to_jsonb(v_month)
  limit 1;
  -- 已經有文章，或排了之後字典拿掉這樣食材：沒有事要做
  if v_item is null or exists (
    select 1 from public.seasonal_links l
    where l.year = v_year and l.month = v_month and l.item_name = v_payload ->> 'item') then
    return jsonb_build_object('exists', true);
  end if;

  return jsonb_build_object(
    'exists', false,
    'ai_enabled', coalesce((select c.ai_enabled from public.app_config c), false),
    'name', v_item ->> 'name',
    'aliases', coalesce((select to_jsonb(i.aliases) from public.dict_ingredients i where i.id = v_item ->> 'ingredientId'), '[]'::jsonb),
    'group', v_item ->> 'group',
    'month', v_month,
    'previous', coalesce((
      select jsonb_agg(jsonb_build_object('url', l.url, 'title', l.title, 'published_month', l.published_month) order by l.position, l.id)
      from public.seasonal_links l
      where l.year = extract(year from v_prev) and l.month = extract(month from v_prev) and l.item_name = v_item ->> 'name'
        and not exists (select 1 from public.seasonal_links h where h.url = l.url and h.hidden_at is not null)
    ), '[]'::jsonb),
    'hidden', coalesce((
      select jsonb_agg(distinct l.url) from public.seasonal_links l where l.hidden_at is not null
    ), '[]'::jsonb)
  );
end;
$$;

--
-- Name: send_friend_request(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.send_friend_request(p_user_id uuid) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
  v_status text;
  v_requested_by uuid;
  v_declined_at timestamptz;
begin
  if p_user_id = v_user then
    return 'self';
  end if;
  if p_user_id is null
     or private.is_blocked(v_user, p_user_id)
     or not exists (select 1 from public.user_profiles p where p.user_id = p_user_id and p.status = 'active') then
    return 'invalid';
  end if;

  select f.status, f.requested_by into v_status, v_requested_by from public.friendships f
    where f.user_low_id = least(v_user, p_user_id) and f.user_high_id = greatest(v_user, p_user_id);
  -- 已經是好友、已經送出過、對方已經邀請過我：照共用的流程
  if v_status = 'accepted' or (v_status = 'pending' and v_requested_by is distinct from v_user) then
    return private.request_friend(v_user, p_user_id, 'suggestion');
  elsif v_status = 'pending' then
    return 'already_requested';
  end if;

  if not private.is_friend_of_friend(v_user, p_user_id) then
    return 'invalid';
  end if;
  -- 對方不想透過「可能認識的人」被加：照常回「已送出」，不讓人知道被擋
  if not coalesce((select s.suggest_me from public.user_settings s where s.user_id = p_user_id), true) then
    perform private.keep_waiting(v_user, p_user_id, now() + interval '30 days');
    return 'requested';
  end if;
  select d.declined_at into v_declined_at from public.friend_request_declines d
    where d.requester_id = v_user and d.target_id = p_user_id and d.declined_at > now() - interval '30 days';
  if found then
    perform private.keep_waiting(v_user, p_user_id, v_declined_at + interval '30 days');
    return 'requested';
  end if;
  if (select count(*) from public.friendships f where f.requested_by = v_user and f.status = 'pending') >= 20 then
    return 'too_many_pending';
  end if;
  return private.request_friend(v_user, p_user_id, 'suggestion');
end;
$$;

--
-- Name: send_friend_request_by_code(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.send_friend_request_by_code(p_code text) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
  v_owner uuid;
begin
  if not private.consume_friend_code_lookup(v_user) then
    return 'rate_limited';
  end if;
  v_owner := private.resolve_friend_code(v_user, p_code);
  if v_owner is null then
    return 'not_found';
  end if;
  return private.request_friend(v_user, v_owner, 'friend_code');
end;
$$;

--
-- Name: set_avatar(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_avatar(p_photo_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := (select auth.uid());
  v_path text;
begin
  if v_user is null or not private.is_active_user() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  delete from public.photos where owner_type = 'avatar' and user_id = v_user;
  if p_photo_id is null then
    return;
  end if;

  v_path := 'users/' || v_user || '/avatar/' || p_photo_id || '.webp';
  insert into public.photos (
    id, user_id, owner_type, owner_id, sort_order, storage_path, feed_path, thumb_path, width, height
  ) values (
    p_photo_id, v_user, 'avatar', v_user, 0, v_path, v_path, v_path, 400, 400
  );
end;
$$;

--
-- Name: set_friend_look_muted(uuid, boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_friend_look_muted(p_friend_id uuid, p_muted boolean) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
begin
  if p_muted is null then
    raise exception 'invalid_argument' using errcode = '22023';
  end if;
  if not private.is_friend(v_user, p_friend_id) then
    raise exception 'not_friends' using errcode = 'P0002';
  end if;
  insert into public.friend_preferences (user_id, friend_id, mute_look_invites)
    values (v_user, p_friend_id, p_muted)
    on conflict (user_id, friend_id) do update set mute_look_invites = excluded.mute_look_invites;
end;
$$;

--
-- Name: set_friend_muted(uuid, boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_friend_muted(p_friend_id uuid, p_muted boolean) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
begin
  if p_muted is null then
    raise exception 'invalid_argument' using errcode = '22023';
  end if;
  if not private.is_friend(v_user, p_friend_id) then
    raise exception 'not_friends' using errcode = 'P0002';
  end if;
  insert into public.friend_preferences (user_id, friend_id, mute_feed)
    values (v_user, p_friend_id, p_muted)
    on conflict (user_id, friend_id) do update set mute_feed = excluded.mute_feed;
end;
$$;

--
-- Name: set_invite_code(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_invite_code(p_invite_id uuid, p_code_hash text) RETURNS timestamp with time zone
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_expires timestamptz := now() + interval '1 hour';
begin
  update public.invites
    set code_hash = p_code_hash, code_expires_at = v_expires
    where id = p_invite_id and status = 'pending' and expires_at > now();
  if not found then
    raise exception 'invite_not_usable' using errcode = 'P0001';
  end if;
  return v_expires;
end;
$$;

--
-- Name: set_share_preview(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_share_preview(p_cook_id uuid, p_image_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
begin
  if p_image_id is not null and not exists (
    select 1 from storage.objects o
    where o.bucket_id = 'share-previews' and o.name = format('%s/%s.jpg', v_user, p_image_id)
  ) then
    raise exception 'preview_missing' using errcode = '23514';
  end if;
  update public.share_links s set og_image_id = p_image_id
  where s.cook_id = p_cook_id and s.user_id = v_user and s.revoked_at is null;
  if not found then
    raise exception 'share_not_found' using errcode = 'P0002';
  end if;
end;
$$;

--
-- Name: versions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.versions (
    id uuid NOT NULL,
    user_id uuid,
    dish_id text,
    dish_matched_by text,
    label text,
    branched_from_version_id uuid,
    starred_cook_id uuid,
    continued_from_cook_id uuid,
    venue_user_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT versions_check CHECK (((dish_id IS NULL) = (dish_matched_by IS NULL))),
    CONSTRAINT versions_check1 CHECK (((branched_from_version_id IS NULL) OR (label IS NOT NULL))),
    CONSTRAINT versions_check2 CHECK ((branched_from_version_id IS DISTINCT FROM id)),
    CONSTRAINT versions_dish_matched_by_check CHECK ((dish_matched_by = ANY (ARRAY['dictionary'::text, 'suffix'::text, 'ai'::text, 'admin'::text]))),
    CONSTRAINT versions_id_check CHECK (private.is_uuid_v7(id)),
    CONSTRAINT versions_label_check CHECK ((btrim(label) <> ''::text))
);

--
-- Name: set_version_label(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_version_label(p_version uuid, p_label text) RETURNS public.versions
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
  v_version public.versions;
  v_label text := nullif(btrim(coalesce(p_label, '')), '');
begin
  select * into v_version from public.versions v where v.id = p_version and v.user_id = v_user for update;
  if not found then
    raise exception 'version_not_found' using errcode = 'P0002';
  end if;
  if v_label is null and v_version.branched_from_version_id is not null then
    raise exception 'version_label_required' using errcode = '23514';
  end if;
  update public.versions v set label = v_label where v.id = p_version returning * into v_version;
  return v_version;
end;
$$;

--
-- Name: set_wish_shared(uuid, boolean, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_wish_shared(p_id uuid, p_shared boolean, p_share_text text DEFAULT NULL::text) RETURNS public.wishes
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
  v_wish public.wishes;
begin
  select * into v_wish from public.wishes w
    where w.id = p_id and w.user_id = v_user and w.deleted_at is null for update;
  if not found then
    raise exception 'wish_not_found' using errcode = 'P0002';
  end if;
  update public.wishes w set
    shared_to_feed = coalesce(p_shared, w.shared_to_feed),
    share_text = case when p_share_text is null then w.share_text else nullif(btrim(p_share_text), '') end
  where w.id = p_id
  returning * into v_wish;
  return v_wish;
end;
$$;

--
-- Name: setup_new_user(uuid, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.setup_new_user(p_user_id uuid, p_display_name text DEFAULT '我'::text, p_timezone text DEFAULT 'Asia/Taipei'::text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  insert into public.user_profiles (user_id) values (p_user_id) on conflict do nothing;
  insert into public.user_identities (user_id, display_name)
    values (p_user_id, coalesce(nullif(btrim(p_display_name), ''), '我'))
    on conflict do nothing;
  insert into public.user_settings (user_id, timezone) values (p_user_id, p_timezone) on conflict do nothing;
  insert into public.entitlements (user_id) values (p_user_id) on conflict do nothing;
  insert into public.analytics_identities (user_id) values (p_user_id) on conflict do nothing;
end;
$$;

--
-- Name: shared_dishes(uuid, text, integer, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.shared_dishes(p_user_id uuid, p_kind text DEFAULT NULL::text, p_limit integer DEFAULT NULL::integer, p_before jsonb DEFAULT NULL::jsonb) RETURNS TABLE(kind text, dish_key text, dish_name text, their_cook_id uuid, their_wish_id uuid, their_thumb_path text, their_thumb_url text, my_cook_id uuid, my_wish_id uuid, my_thumb_path text, my_thumb_url text, latest_at timestamp with time zone, their_at timestamp with time zone, my_at timestamp with time zone, their_excerpt text, my_excerpt text, their_share_text text, my_note text, their_marked_only boolean, my_marked_only boolean, their_ancestor jsonb, my_ancestor jsonb, their_source_cook_id uuid, my_source_cook_id uuid)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
  v_kinds constant text[] := array['both_cooked', 'i_cooked_they_want', 'they_cooked_i_want', 'both_want'];
begin
  if not private.can_open_person(v_user, p_user_id) then
    return;
  end if;

  return query
  -- 同一道菜的配對與去重在 friend_dish_pairs；這裡只挑游標之後的、要的那一組，每組各自從最新的數起
  with ranked as (
    select d.*, row_number() over (partition by d.rank order by d.latest desc, d.gkey) as rn
    from private.friend_dish_pairs(v_user, array[p_user_id]) d
    where (p_kind is null or v_kinds[d.rank] = p_kind)
      and (p_before is null
        or d.latest < (p_before ->> 'at')::timestamptz
        or (d.latest = (p_before ->> 'at')::timestamptz and d.gkey > (p_before ->> 'key')))
  )
  select
    v_kinds[d.rank],
    d.gkey,
    d.t_title,
    d.t_cook,
    case when d.t_cook is null then d.t_wish end,
    tp.thumb_path,
    case when tp.thumb_path is null then (
      select a.thumbnail_url from public.ancestors a
      where a.id = any (d.t_ancestors) and a.thumbnail_url is not null order by a.id limit 1
    ) end,
    d.m_cook,
    case when d.m_cook is null then d.m_wish end,
    mp.thumb_path,
    case when mp.thumb_path is null then (
      select a.thumbnail_url from public.ancestors a
      where a.id = any (d.m_ancestors) and a.thumbnail_url is not null order by a.id limit 1
    ) end,
    d.latest,
    coalesce(tc.published_at, tw.created_at),
    coalesce(mc.published_at, mw.created_at),
    private.body_excerpt(tc.body),
    private.body_excerpt(mc.body),
    tw.share_text,
    mw.note,
    d.t_cook is null and d.rank in (1, 3),
    d.m_cook is null and d.rank in (1, 2),
    -- 祖先：參考了好幾個網址時，先挑兩邊都有的那一個，再挑有縮圖的
    (select to_jsonb(a) from public.ancestors a where a.id = any (d.t_ancestors)
      order by a.id <> all (d.m_ancestors), a.thumbnail_url is null, a.id limit 1),
    (select to_jsonb(a) from public.ancestors a where a.id = any (d.m_ancestors)
      order by a.id <> all (d.t_ancestors), a.thumbnail_url is null, a.id limit 1),
    -- 想做的來源紀錄：看得到才給
    (select sc.id from public.cooks sc
      where sc.id = tw.source_cook_id and sc.status = 'published' and sc.deleted_at is null and sc.purged_at is null
        and (sc.user_id = v_user or private.can_view_cook(v_user, sc.id))),
    (select sc.id from public.cooks sc
      where sc.id = mw.source_cook_id and sc.status = 'published' and sc.deleted_at is null and sc.purged_at is null
        and (sc.user_id = v_user or private.can_view_cook(v_user, sc.id)))
  from ranked d
  left join public.cooks tc on tc.id = d.t_cook
  left join public.cooks mc on mc.id = d.m_cook
  -- 想做只在那一邊沒有紀錄時才讀（和回傳的 wish_id 一致）
  left join public.wishes tw on tw.id = d.t_wish and d.t_cook is null
  left join public.wishes mw on mw.id = d.m_wish and d.m_cook is null
  left join lateral (
    select ph.thumb_path from public.photos ph
    where ph.owner_type = 'cook' and ph.owner_id = d.t_cook
    order by ph.sort_order limit 1
  ) tp on true
  left join lateral (
    select ph.thumb_path from public.photos ph
    where ph.owner_type = 'cook' and ph.owner_id = d.m_cook
    order by ph.sort_order limit 1
  ) mp on true
  where p_limit is null or d.rn <= p_limit
  order by d.rank, d.latest desc, d.gkey;
end;
$$;

--
-- Name: show_prompt_card(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.show_prompt_card(p_kind text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_uid uuid := private.require_active_user();
  v_card jsonb;
  v_count integer;
begin
  if p_kind is null or p_kind not in ('install', 'push') then
    raise exception 'invalid_kind';
  end if;
  select s.prompt_cards->p_kind into v_card from public.user_settings s where s.user_id = v_uid for update;
  if not found or coalesce(v_card ? 'shownAt', false) then
    return false;
  end if;
  v_count := coalesce((v_card->>'appearances')::integer, 0);
  if v_count >= 2 then
    return false;
  end if;
  update public.user_settings s
     set prompt_cards = s.prompt_cards || jsonb_build_object(p_kind, jsonb_build_object('appearances', v_count + 1, 'shownAt', now()))
   where s.user_id = v_uid;
  return true;
end;
$$;

--
-- Name: show_suggestion_card(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.show_suggestion_card() RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_uid uuid := private.require_active_user();
begin
  update public.user_settings s
     set suggestion_card = jsonb_build_object(
       'schemaVersion', 1, 'appearances', least((s.suggestion_card->>'appearances')::integer + 1, 3), 'shownAt', now())
   where s.user_id = v_uid and not private.suggestion_card_active(s.suggestion_card);
  return found;
end;
$$;

--
-- Name: star_cook(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.star_cook(p_version uuid, p_cook uuid DEFAULT NULL::uuid) RETURNS public.versions
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
  v_version public.versions;
begin
  select * into v_version from public.versions v where v.id = p_version and v.user_id = v_user for update;
  if not found then
    raise exception 'version_not_found' using errcode = 'P0002';
  end if;
  if p_cook is not null and not exists (
    select 1 from public.cooks c
    where c.id = p_cook and c.version_id = p_version and c.user_id = v_user
      and c.status = 'published' and c.deleted_at is null and c.purged_at is null
  ) then
    raise exception 'cook_not_in_version' using errcode = '23514';
  end if;
  update public.versions v set starred_cook_id = p_cook where v.id = p_version returning * into v_version;
  return v_version;
end;
$$;

--
-- Name: stop_public_share(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.stop_public_share(p_cook_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
begin
  update public.share_links s set revoked_at = now()
  where s.cook_id = p_cook_id and s.user_id = v_user and s.revoked_at is null;
end;
$$;

--
-- Name: submit_feedback(uuid, text, text, integer, text, text, boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.submit_feedback(p_id uuid, p_kind text, p_message text, p_screenshot_count integer, p_app_version text, p_platform text, p_installed boolean) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
declare
  v_user uuid := private.require_active_user();
  v_owner uuid;
  v_message text := regexp_replace(coalesce(p_message, ''), '^\s+|\s+$', '', 'g');
  i integer;
begin
  -- 同一個人的送出排隊，次數上限與重送才判得準
  perform pg_advisory_xact_lock(hashtextextended('feedback:' || v_user::text, 0));

  select f.user_id into v_owner from public.feedback f where f.id = p_id;
  if found then
    if v_owner <> v_user then
      raise exception 'invalid_argument' using errcode = '22023';
    end if;
    return; -- 重送
  end if;

  if p_id is null or not coalesce(private.is_uuid_v7(p_id), false)
     or p_kind is null or p_kind not in ('bug', 'idea')
     or char_length(v_message) not between 1 and 1000
     or p_screenshot_count is null or p_screenshot_count not between 0 and 3
     or p_app_version is null or char_length(p_app_version) not between 1 and 32
     or p_platform is null or p_platform not in ('ios', 'android', 'desktop')
     or p_installed is null then
    raise exception 'invalid_argument' using errcode = '22023';
  end if;

  if (select count(*) from public.feedback f where f.user_id = v_user and f.created_at > now() - interval '24 hours') >= 10 then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;

  for i in 1..p_screenshot_count loop
    if not exists (
      select 1 from storage.objects o
      where o.bucket_id = 'feedback' and o.name = format('users/%s/%s/%s.webp', v_user, p_id, i)
    ) then
      raise exception 'screenshot_missing' using errcode = '23514';
    end if;
  end loop;

  insert into public.feedback (id, user_id, kind, message, screenshot_count, app_version, platform, installed)
    values (p_id, v_user, p_kind, v_message, p_screenshot_count, p_app_version, p_platform, p_installed);
end;
$_$;

--
-- Name: submit_join_request(text, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.submit_join_request(p_token text, p_name text, p_source_hash text) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_name text := btrim(p_name);
  v_cook uuid;
  v_owner uuid;
begin
  if v_name is null or char_length(v_name) not between 1 and 20
     or p_source_hash is null or char_length(p_source_hash) not between 1 and 128 then
    raise exception 'invalid_argument' using errcode = '22023';
  end if;
  select x.cook_id, x.user_id into v_cook, v_owner from private.public_share_cook(p_token) x;
  if not found then
    return 'not_found';
  end if;

  -- 同一個來源、同一位作者同時送時排隊，免得超過上限
  perform pg_advisory_xact_lock(hashtextextended('join-source:' || p_source_hash, 0));
  if (select count(*) from public.join_request_attempts a
        where a.source_hash = p_source_hash and a.created_at > now() - interval '1 hour') >= 3
     or (select count(*) from public.join_request_attempts a
        where a.source_hash = p_source_hash and a.created_at > now() - interval '24 hours') >= 5 then
    return 'limited';
  end if;
  insert into public.join_request_attempts (source_hash) values (p_source_hash);

  perform pg_advisory_xact_lock(hashtextextended('join-owner:' || v_owner::text, 0));
  if exists (select 1 from public.join_requests r
              where r.owner_user_id = v_owner and r.status = 'pending' and btrim(r.name) = v_name) then
    return 'ok';
  end if;
  if (select count(*) from public.join_requests r
        where r.owner_user_id = v_owner and r.status = 'pending'
          and r.created_at > now() - interval '30 days') >= 20 then
    return 'limited';
  end if;
  insert into public.join_requests (owner_user_id, cook_id, name) values (v_owner, v_cook, v_name);

  -- 通知不寫對方填的名字；還沒讀過的合併成一則
  if private.notify_enabled(v_owner, 'join_request') then
    update public.notifications n set item_count = n.item_count + 1, updated_at = now()
      where n.user_id = v_owner and n.type = 'join_request' and n.read_at is null;
    if not found then
      insert into public.notifications (user_id, type, actor_ids, actor_count, item_count)
        values (v_owner, 'join_request', '{}', 0, 1);
    end if;
  end if;
  return 'ok';
end;
$$;

--
-- Name: subscribe_push(text, text, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.subscribe_push(p_endpoint text, p_p256dh text, p_auth_secret text, p_platform text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
  v_session uuid := nullif(auth.jwt() ->> 'session_id', '')::uuid;
begin
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth_secret, platform, session_id)
  values (v_user, p_endpoint, p_p256dh, p_auth_secret, p_platform, v_session)
  on conflict (endpoint) do update set
    user_id = excluded.user_id,
    p256dh = excluded.p256dh,
    auth_secret = excluded.auth_secret,
    platform = excluded.platform,
    session_id = excluded.session_id,
    failure_count = 0;

  delete from public.push_subscriptions s
  where s.user_id = v_user
    and s.id in (
      select o.id from public.push_subscriptions o
      where o.user_id = v_user
      order by o.created_at desc, o.id desc
      offset 10
    );
end;
$$;

--
-- Name: suggest_dish_names(text, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.suggest_dish_names(p_query text, p_limit integer DEFAULT 5) RETURNS SETOF text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  with q as (
    select private.normalize_term(btrim(coalesce(p_query, ''))) as term
  ),
  mine as (
    select btrim(c.title) as name, 0 as grp, 0 as len,
           max(c.cooked_on) as cooked_on, max(c.published_at) as published_at
    from public.cooks c, q
    where q.term <> ''
      and c.user_id = (select auth.uid())
      and c.status = 'published' and c.deleted_at is null and c.purged_at is null
      and strpos(private.normalize_term(c.title), q.term) > 0
    group by btrim(c.title)
  ),
  dict as (
    select d.name, 1 as grp, length(d.name) as len, null::date as cooked_on, null::timestamptz as published_at
    from public.dishes d, q
    where q.term <> '' and not d.deprecated
      -- like 才用得到 match_terms 的 trigram 索引；名稱與別名正規化後沒有空白，所以不會跨詞比對
      and private.dish_trgm_text(d.match_terms) like
        '%' || replace(replace(replace(q.term, '\', '\\'), '%', '\%'), '_', '\_') || '%'
      and exists (select 1 from unnest(d.match_terms) m where strpos(m, q.term) > 0)
  ),
  merged as (
    select distinct on (private.normalize_term(u.name)) u.*
    from (select * from mine union all select * from dict) u
    order by private.normalize_term(u.name), u.grp
  )
  select m.name
  from merged m
  order by m.grp, m.cooked_on desc nulls last, m.published_at desc nulls last, m.len, m.name
  limit greatest(least(coalesce(p_limit, 5), 20), 0);
$$;

--
-- Name: suggestion_card(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.suggestion_card() RETURNS TABLE(user_id uuid, display_name text, mutual_names text[], more_mutuals boolean, mutual_ids uuid[])
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select * from private.suggestion_card_people(private.require_active_user());
$$;

--
-- Name: text_limits(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.text_limits() RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select a.text_limits from public.app_config a;
$$;

--
-- Name: toggle_comment_reaction(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.toggle_comment_reaction(p_comment_id uuid, p_kind text DEFAULT 'heart'::text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
  v_deleted integer;
  v_owner uuid;
  v_post uuid;
  v_new integer;
begin
  if not private.can_view_comment(v_user, p_comment_id) then
    raise exception 'comment_not_found' using errcode = 'P0002';
  end if;
  delete from public.comment_reactions r where r.user_id = v_user and r.comment_id = p_comment_id and r.kind = p_kind;
  get diagnostics v_deleted = row_count;
  if v_deleted > 0 then
    return false;
  end if;
  -- kind 不是 heart 時由資料表的檢查擋下（23514）
  insert into public.comment_reactions (user_id, comment_id, kind) values (v_user, p_comment_id, p_kind);

  select c.user_id, c.post_id into v_owner, v_post from public.comments c where c.id = p_comment_id;
  if v_owner is not null
     and v_owner <> v_user
     and private.can_view_post(v_owner, v_post)
     and private.notify_enabled(v_owner, 'comment_reaction') then
    insert into public.comment_reaction_notices (comment_id, actor_id) values (p_comment_id, v_user)
      on conflict do nothing;
    get diagnostics v_new = row_count;
    if v_new > 0 then
      perform private.notify_merge(v_owner, 'comment_reaction', v_post, v_user);
    end if;
  end if;
  return true;
end;
$$;

--
-- Name: toggle_reaction(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.toggle_reaction(p_post_id uuid, p_kind text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
  v_deleted integer;
  v_author uuid;
  v_new integer;
begin
  if not private.can_view_post(v_user, p_post_id)
     or not exists (select 1 from public.posts p where p.id = p_post_id and p.deleted_at is null) then
    raise exception 'post_not_found' using errcode = 'P0002';
  end if;
  delete from public.reactions r where r.user_id = v_user and r.post_id = p_post_id and r.kind = p_kind;
  get diagnostics v_deleted = row_count;
  if v_deleted > 0 then
    return false;
  end if;
  -- kind 不在 24 種裡面時由資料表的檢查擋下（23514）
  insert into public.reactions (user_id, post_id, kind) values (v_user, p_post_id, p_kind);

  select p.author_id into v_author from public.posts p where p.id = p_post_id;
  if v_author is not null
     and v_author <> v_user
     and not private.is_blocked(v_user, v_author)
     and private.can_view_post(v_author, p_post_id)
     and private.notify_enabled(v_author, 'reaction') then
    insert into public.reaction_notices (post_id, actor_id) values (p_post_id, v_user)
      on conflict do nothing;
    get diagnostics v_new = row_count;
    if v_new > 0 then
      perform private.notify_merge(v_author, 'reaction', p_post_id, v_user);
    end if;
  end if;
  return true;
end;
$$;

--
-- Name: track_events(uuid, text, text, boolean, jsonb, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.track_events(p_user_id uuid, p_app_version text, p_platform text, p_installed boolean, p_events jsonb, p_dropped integer DEFAULT 0) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_analytics_id uuid;
  v_opt_out boolean;
  v_count integer;
  v_i integer;
begin
  select a.analytics_id, coalesce(s.analytics_opt_out, false)
    into v_analytics_id, v_opt_out
    from public.analytics_identities a
    left join public.user_settings s on s.user_id = a.user_id
    where a.user_id = p_user_id;
  if v_analytics_id is null or v_opt_out then
    return 0;
  end if;

  if jsonb_typeof(p_events) <> 'array' or jsonb_array_length(p_events) > 50 then
    raise exception '事件格式不對' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_events) e
    where e ->> 'name' is null or e ->> 'name' <> all (private.product_event_names())
  ) then
    raise exception '事件名稱不在清單內' using errcode = '22023';
  end if;

  insert into public.product_events (analytics_id, session_id, name, screen, props, app_version, platform, installed, at)
    select v_analytics_id,
           (e ->> 'sessionId')::uuid,
           e ->> 'name',
           e ->> 'screen',
           jsonb_build_object('schemaVersion', 1) || coalesce(e -> 'props', '{}'::jsonb),
           p_app_version, p_platform, p_installed,
           (e ->> 'at')::timestamptz
    from jsonb_array_elements(p_events) e;
  get diagnostics v_count = row_count;

  -- 有被丟掉的事件：只記一筆代號與數量（每個丟掉的事件累加一次），不記內容
  if p_dropped > 0 then
    for v_i in 1..least(p_dropped, 100) loop
      perform private.log_error('edge_function', 'track_event_dropped', 'track', 'info', p_app_version, p_platform);
    end loop;
  end if;

  return v_count;
end;
$$;

--
-- Name: track_perf(uuid, text, text, text, boolean, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.track_perf(p_user_id uuid, p_app_version text, p_build_id text, p_platform text, p_installed boolean, p_samples jsonb) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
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

--
-- Name: unblock_user(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.unblock_user(p_user_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
begin
  delete from public.blocks b where b.user_id = v_user and b.blocked_user_id = p_user_id;
end;
$$;

--
-- Name: unmark_wish_done(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.unmark_wish_done(p_id uuid) RETURNS public.wishes
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
  v_wish public.wishes;
begin
  update public.wishes w set done_at = null
    where w.id = p_id and w.user_id = v_user and w.deleted_at is null
    returning * into v_wish;
  if not found then
    raise exception 'wish_not_found' using errcode = 'P0002';
  end if;
  return v_wish;
end;
$$;

--
-- Name: unsubscribe_push(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.unsubscribe_push(p_endpoint text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
begin
  delete from public.push_subscriptions s where s.user_id = v_user and s.endpoint = p_endpoint;
end;
$$;

--
-- Name: update_comment(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.update_comment(p_id uuid, p_text text) RETURNS public.comments
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
  v_row public.comments;
begin
  select * into v_row from public.comments c where c.id = p_id for update;
  if not found
     or v_row.deleted_at is not null
     or not private.can_view_post(v_user, v_row.post_id) then
    raise exception 'comment_not_found' using errcode = 'P0002';
  end if;
  -- 動態的作者也不能改別人的留言
  if v_row.user_id is distinct from v_user then
    raise exception 'comment_forbidden' using errcode = '42501';
  end if;
  update public.comments c set text = btrim(p_text) where c.id = p_id
  returning * into v_row;
  return v_row;
end;
$$;

--
-- Name: update_cook(uuid, timestamp with time zone, jsonb, jsonb, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.update_cook(p_id uuid, p_expected_updated_at timestamp with time zone, p_fields jsonb DEFAULT '{}'::jsonb, p_sources jsonb DEFAULT NULL::jsonb, p_photos jsonb DEFAULT NULL::jsonb) RETURNS public.cooks
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
declare
  v_user uuid := private.require_active_user();
  v_cook public.cooks;
  v_title text;
  v_body text;
  v_subtitle text;
  v_text_changed boolean;
begin
  p_fields := coalesce(nullif(p_fields, 'null'::jsonb), '{}');
  p_sources := nullif(p_sources, 'null'::jsonb);
  perform private.assert_json_matches('fields', '{
    "type": "object", "additionalProperties": false,
    "properties": {
      "title": { "type": "string" },
      "subtitle": { "type": ["string", "null"] },
      "body": { "type": ["string", "null"] },
      "cooked_on": { "type": "string", "pattern": "^[0-9]{4}-[0-9]{2}-[0-9]{2}$" },
      "visibility": { "enum": ["friends", "private"] },
      "distance": { "enum": ["same", "tweak", "major", "remix", null] },
      "photo_ratio": { "enum": ["tall", "square", "wide", null] }
    }
  }', p_fields);
  p_photos := nullif(p_photos, 'null'::jsonb);
  if p_photos is not null then
    perform private.assert_json_matches('photos', '{
      "type": "array", "maxItems": 50,
      "items": {
        "type": "object", "required": ["id", "width", "height"], "additionalProperties": false,
        "properties": {
          "id": { "type": "string" },
          "width": { "type": "integer", "minimum": 1, "maximum": 4000 },
          "height": { "type": "integer", "minimum": 1, "maximum": 4000 },
          "caption": { "type": ["string", "null"] },
          "taken_at": { "type": ["string", "null"] }
        }
      }
    }', p_photos);
  end if;
  if p_sources is not null then
    perform private.assert_json_matches('sources', '{
      "type": "array", "maxItems": 20,
      "items": {
        "type": "object", "required": ["kind"], "additionalProperties": false,
        "properties": {
          "kind": { "type": "string" }, "ancestor_id": { "type": "string" },
          "source_cook_id": { "type": "string" }, "try_later_id": { "type": ["string", "null"] }
        }
      }
    }', p_sources);
  end if;

  select * into v_cook from public.cooks c where c.id = p_id and c.user_id = v_user for update;
  if not found then
    raise exception 'cook_not_found' using errcode = 'P0002';
  end if;
  if v_cook.status <> 'published' or v_cook.deleted_at is not null or v_cook.purged_at is not null then
    raise exception 'cook_not_editable' using errcode = '23514';
  end if;
  if v_cook.updated_at <> p_expected_updated_at then
    raise exception 'cook_conflict' using errcode = 'P0001';
  end if;

  v_title := case when p_fields ? 'title'
    then btrim(regexp_replace(p_fields ->> 'title', '\s*[\r\n]+\s*', ' ', 'g'))
    else v_cook.title end;
  if v_title = '' then
    raise exception 'cook_incomplete' using errcode = '23514', detail = 'title';
  end if;
  v_body := case when p_fields ? 'body' then nullif(btrim(p_fields ->> 'body'), '') else v_cook.body end;
  v_subtitle := case when p_fields ? 'subtitle' then private.clean_subtitle(p_fields ->> 'subtitle') else v_cook.subtitle end;
  v_text_changed := v_title is distinct from v_cook.title or v_body is distinct from v_cook.body
    or v_subtitle is distinct from v_cook.subtitle;

  update public.cooks c set
    title = v_title,
    subtitle = v_subtitle,
    body = v_body,
    cooked_on = coalesce((p_fields ->> 'cooked_on')::date, c.cooked_on),
    visibility = coalesce(p_fields ->> 'visibility', c.visibility),
    distance = case when p_fields ? 'distance' then p_fields ->> 'distance' else c.distance end,
    photo_ratio = case when p_fields ? 'photo_ratio' then p_fields ->> 'photo_ratio' else c.photo_ratio end,
    edited_at = case when v_text_changed then now() else c.edited_at end
  where c.id = p_id;

  -- 照片清單（完整清單）：和文字一起在這個交易裡存好。發佈後至少 1 張；上限與路徑檢查在 apply_cook_photos。
  -- 拿掉的照片只刪資料列，檔案由每週的孤兒照片檔掃描清掉。不動 published_at，動態上的位置不變。
  if p_photos is not null then
    if jsonb_array_length(p_photos) < 1 then
      raise exception 'cook_incomplete' using errcode = '23514', detail = 'photos';
    end if;
    perform private.apply_cook_photos(v_user, p_id, p_photos);
  end if;
  -- 帶了照片或改了比例：照片要符合比例（空的比例不檢查）
  if (p_photos is not null or p_fields ? 'photo_ratio') and private.cook_photos_pending(p_id) then
    raise exception 'photo_edits_pending' using errcode = '23514';
  end if;
  if p_sources is not null then
    perform private.apply_cook_sources(p_id, p_sources);
  end if;
  -- 「用了」：來源或日期有動時，整份再檢查一次（不晚於這一筆、最多 5 個）
  if p_sources is not null or p_fields ? 'cooked_on' then
    perform private.check_cook_uses(p_id);
  end if;

  if v_text_changed then
    update public.cook_diffs d set stale = true where d.cook_id = p_id;
    perform private.enqueue_organize_cook(p_id, interval '5 minutes');
  end if;

  select * into v_cook from public.cooks c where c.id = p_id;
  return v_cook;
end;
$_$;

--
-- Name: update_wish_collection_items(uuid, uuid[], uuid[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.update_wish_collection_items(p_collection_id uuid, p_add uuid[] DEFAULT '{}'::uuid[], p_remove uuid[] DEFAULT '{}'::uuid[]) RETURNS TABLE(added integer, removed integer)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
  v_add uuid[] := coalesce(p_add, '{}');
  v_remove uuid[] := coalesce(p_remove, '{}');
  v_added integer;
  v_removed integer;
begin
  if cardinality(v_add) > 200 or cardinality(v_remove) > 200 then
    raise exception 'invalid_argument' using errcode = '22023';
  end if;
  perform 1 from public.wish_collections c
    where c.id = p_collection_id and c.user_id = v_user and c.deleted_at is null
    for update;
  if not found then
    raise exception 'collection_not_found' using errcode = 'P0002';
  end if;
  -- 加進的要是自己沒刪除的想做；拿掉的要是自己的（整批不做）
  if exists (
    select 1 from unnest(v_add) a(id)
    where not exists (select 1 from public.wishes w where w.id = a.id and w.user_id = v_user and w.deleted_at is null)
  ) or exists (
    select 1 from unnest(v_remove) r(id)
    where not exists (select 1 from public.wishes w where w.id = r.id and w.user_id = v_user)
  ) then
    raise exception 'wish_not_found' using errcode = 'P0002';
  end if;

  delete from public.wish_collection_items i
    where i.collection_id = p_collection_id and i.wish_id = any (v_remove) and not (i.wish_id = any (v_add));
  get diagnostics v_removed = row_count;

  insert into public.wish_collection_items (collection_id, wish_id, user_id)
    select p_collection_id, a.id, v_user from (select distinct unnest(v_add) as id) a
    on conflict do nothing;
  get diagnostics v_added = row_count;

  return query select v_added, v_removed;
end;
$$;

--
-- Name: upsert_ancestor(text, text, text, text, text, text, text, boolean, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.upsert_ancestor(p_key text, p_url text, p_kind text, p_title text, p_thumbnail_url text, p_site_name text, p_domain text, p_embeddable boolean, p_fetch_status text) RETURNS public.ancestors
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_row public.ancestors;
begin
  insert into public.ancestors as a (key, url, kind, title, thumbnail_url, site_name, domain, embeddable, fetch_status, fetched_at)
    values (p_key, p_url, p_kind, nullif(btrim(p_title), ''), nullif(btrim(p_thumbnail_url), ''), nullif(btrim(p_site_name), ''),
            p_domain, coalesce(p_embeddable, false), p_fetch_status, now())
    on conflict (key) do update set
      url = excluded.url,
      kind = excluded.kind,
      title = excluded.title,
      thumbnail_url = excluded.thumbnail_url,
      site_name = excluded.site_name,
      domain = excluded.domain,
      embeddable = excluded.embeddable,
      fetch_status = excluded.fetch_status,
      fetched_at = now()
    where excluded.fetch_status <> 'failed' or a.fetch_status = 'failed'
    returning a.* into v_row;
  if v_row.id is null then
    select a.* into v_row from public.ancestors a where a.key = p_key;
  end if;
  return v_row;
end;
$$;

--
-- Name: version_history(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.version_history(p_version uuid) RETURNS TABLE(cook_id uuid, title text, subtitle text, body text, cooked_on date, distance text, visibility text, published_at timestamp with time zone, edited_at timestamp with time zone, is_starred boolean, photo_count integer, cover_photo_id uuid, cover_thumb_path text, cover_feed_path text, sources jsonb, diff jsonb)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select c.id, c.title, c.subtitle, c.body, c.cooked_on, c.distance, c.visibility, c.published_at, c.edited_at,
         coalesce(c.id = v.starred_cook_id, false),
         (select count(*)::int from public.photos p where p.owner_type = 'cook' and p.owner_id = c.id),
         ph.id, ph.thumb_path, ph.feed_path,
         coalesce((
           select jsonb_agg(jsonb_build_object(
             'kind', s.kind,
             'ancestor', jsonb_build_object(
               'id', a.id, 'url', a.url, 'kind', a.kind, 'title', a.title, 'thumbnail_url', a.thumbnail_url,
               'site_name', a.site_name, 'domain', a.domain, 'embeddable', a.embeddable, 'fetch_status', a.fetch_status)
           ) order by s.created_at, s.id)
           from public.cook_sources s join public.ancestors a on a.id = s.ancestor_id
           where s.cook_id = c.id and s.kind = 'ancestor'
         ), '[]'::jsonb),
         (select jsonb_build_object(
            'labels', (select coalesce(jsonb_agg(ch ->> 'label' order by o), '[]'::jsonb)
                       from jsonb_array_elements(d.data -> 'changes') with ordinality t (ch, o)),
            'ai_distance', d.ai_distance, 'stale', d.stale)
          from public.cook_diffs d where d.cook_id = c.id)
  from public.cooks c
  join public.versions v on v.id = c.version_id
  left join lateral (
    select p.id, p.thumb_path, p.feed_path from public.photos p
    where p.owner_type = 'cook' and p.owner_id = c.id order by p.sort_order limit 1
  ) ph on true
  where c.version_id = p_version
    and c.status = 'published' and c.deleted_at is null and c.purged_at is null
    and private.can_view_cook((select auth.uid()), c.id)
  order by c.cooked_on desc, c.published_at desc, c.id desc;
$$;

--
-- Name: wish_companions(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.wish_companions(p_wish_id uuid) RETURNS TABLE(kind text, level text, user_id uuid, display_name text, cook_id uuid, created_at timestamp with time zone)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
begin
  if not exists (
    select 1 from public.wishes w
    where w.id = p_wish_id and w.deleted_at is null
      and (w.user_id = v_user or private.can_view_post(v_user, w.id))
  ) then
    return;
  end if;
  return query
  select r.kind, r.level, r.user_id, r.display_name, r.cook_id, r.at
  from private.wish_companion_rows(v_user, array[p_wish_id]) r
  order by r.kind, r.at desc, r.user_id;
end;
$$;

--
-- Name: wish_list_social(uuid[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.wish_list_social(p_ids uuid[]) RETURNS TABLE(wish_id uuid, also_count integer, also_name text, also_user_ids uuid[], cooked_count integer, cooked_name text, cooked_user_ids uuid[], also_names text[], cooked_names text[], you_also boolean, you_cooked boolean)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
  v_ids uuid[];
begin
  if cardinality(coalesce(p_ids, '{}')) > 200 then
    raise exception 'invalid_argument: p_ids' using errcode = '22023';
  end if;
  select coalesce(array_agg(w.id), '{}') into v_ids
    from public.wishes w
    where w.id = any (coalesce(p_ids, '{}')) and w.user_id = v_user and w.deleted_at is null;
  if cardinality(v_ids) = 0 then
    return;
  end if;
  return query
  select s.wish_id, s.also_count, s.also_name, s.also_user_ids, s.cooked_count, s.cooked_name, s.cooked_user_ids,
    s.also_names, s.cooked_names, s.you_also, s.you_cooked
  from private.wish_social(v_user, v_ids) s;
end;
$$;

--
-- Name: first_share_notified; Type: TABLE; Schema: private; Owner: -
--

CREATE TABLE private.first_share_notified (
    user_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

--
-- Name: version_dish_objections; Type: TABLE; Schema: private; Owner: -
--

CREATE TABLE private.version_dish_objections (
    version_id uuid NOT NULL,
    dish_id text NOT NULL,
    name text NOT NULL,
    CONSTRAINT version_dish_objections_name_check CHECK (((char_length(name) >= 1) AND (char_length(name) <= 10)))
);

--
-- Name: version_suggested_names; Type: TABLE; Schema: private; Owner: -
--

CREATE TABLE private.version_suggested_names (
    version_id uuid NOT NULL,
    name text NOT NULL,
    CONSTRAINT version_suggested_names_name_check CHECK (((char_length(name) >= 1) AND (char_length(name) <= 10)))
);

--
-- Name: admin_audit_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.admin_audit_logs (
    id uuid DEFAULT private.uuid_v7() NOT NULL,
    admin_user_id uuid NOT NULL,
    action text NOT NULL,
    target_type text,
    target_id text,
    detail jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT admin_audit_logs_action_check CHECK ((action ~ '^[a-z_]+\.[a-z_]+$'::text)),
    CONSTRAINT admin_audit_logs_detail_check CHECK ((jsonb_typeof(detail) = 'object'::text)),
    CONSTRAINT admin_audit_logs_id_check CHECK (private.is_uuid_v7(id)),
    CONSTRAINT admin_audit_logs_target_id_check CHECK (((target_id IS NULL) OR (char_length(target_id) <= 64))),
    CONSTRAINT admin_audit_logs_target_type_check CHECK (((target_type IS NULL) OR (target_type ~ '^[a-z_]+$'::text)))
);

--
-- Name: ai_rate_counters; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ai_rate_counters (
    user_id uuid NOT NULL,
    bucket text NOT NULL,
    window_start timestamp with time zone NOT NULL,
    count integer DEFAULT 0 NOT NULL,
    blocked integer DEFAULT 0 NOT NULL,
    CONSTRAINT ai_rate_counters_blocked_check CHECK ((blocked >= 0)),
    CONSTRAINT ai_rate_counters_bucket_check CHECK ((bucket = ANY (ARRAY['minute'::text, 'hour'::text, 'link_minute'::text, 'link_hour'::text]))),
    CONSTRAINT ai_rate_counters_count_check CHECK ((count >= 0))
);

--
-- Name: ai_spend_monthly; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ai_spend_monthly (
    id uuid DEFAULT private.uuid_v7() NOT NULL,
    month text NOT NULL,
    scope text NOT NULL,
    user_id uuid,
    total_usd numeric(14,8) DEFAULT 0 NOT NULL,
    call_count integer DEFAULT 0 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ai_spend_monthly_call_count_check CHECK ((call_count >= 0)),
    CONSTRAINT ai_spend_monthly_check CHECK (((scope = 'global'::text) = (user_id IS NULL))),
    CONSTRAINT ai_spend_monthly_month_check CHECK ((month ~ '^[0-9]{4}-[0-9]{2}$'::text)),
    CONSTRAINT ai_spend_monthly_scope_check CHECK ((scope = ANY (ARRAY['global'::text, 'user'::text]))),
    CONSTRAINT ai_spend_monthly_total_usd_check CHECK ((total_usd >= (0)::numeric))
);

--
-- Name: ai_usage_alerts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ai_usage_alerts (
    id uuid DEFAULT private.uuid_v7() NOT NULL,
    user_id uuid,
    kind text NOT NULL,
    detail jsonb DEFAULT '{}'::jsonb NOT NULL,
    dedupe_key text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    resolved_at timestamp with time zone,
    resolved_by uuid,
    resolution text,
    CONSTRAINT ai_usage_alerts_check CHECK (((resolved_at IS NULL) = (resolution IS NULL))),
    CONSTRAINT ai_usage_alerts_dedupe_key_check CHECK ((char_length(dedupe_key) <= 200)),
    CONSTRAINT ai_usage_alerts_detail_check CHECK ((jsonb_typeof(detail) = 'object'::text)),
    CONSTRAINT ai_usage_alerts_id_check CHECK (private.is_uuid_v7(id)),
    CONSTRAINT ai_usage_alerts_kind_check CHECK ((kind = ANY (ARRAY['rate_limited'::text, 'fair_use_daily'::text, 'fair_use_monthly'::text, 'repeated_input'::text, 'oversized_input'::text, 'multi_device_burst'::text, 'budget_80'::text, 'budget_100'::text]))),
    CONSTRAINT ai_usage_alerts_resolution_check CHECK ((resolution = ANY (ARRAY['ok'::text, 'override_raised'::text, 'ai_paused'::text])))
);

--
-- Name: ai_usage_records; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ai_usage_records (
    id uuid DEFAULT private.uuid_v7() NOT NULL,
    user_id uuid,
    task text NOT NULL,
    model text NOT NULL,
    input_tokens integer DEFAULT 0 NOT NULL,
    output_tokens integer DEFAULT 0 NOT NULL,
    cache_read_tokens integer DEFAULT 0 NOT NULL,
    cache_write_tokens integer DEFAULT 0 NOT NULL,
    cost_usd numeric(14,8) NOT NULL,
    ok boolean NOT NULL,
    latency_ms integer,
    input_hash text,
    input_ratio smallint,
    session_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    outcome text,
    CONSTRAINT ai_usage_records_cache_read_tokens_check CHECK ((cache_read_tokens >= 0)),
    CONSTRAINT ai_usage_records_cache_write_tokens_check CHECK ((cache_write_tokens >= 0)),
    CONSTRAINT ai_usage_records_cost_usd_check CHECK ((cost_usd >= (0)::numeric)),
    CONSTRAINT ai_usage_records_id_check CHECK (private.is_uuid_v7(id)),
    CONSTRAINT ai_usage_records_input_hash_check CHECK (((input_hash IS NULL) OR (input_hash ~ '^[0-9a-f]{32}$'::text))),
    CONSTRAINT ai_usage_records_input_ratio_check CHECK (((input_ratio IS NULL) OR ((input_ratio >= 0) AND (input_ratio <= 100)))),
    CONSTRAINT ai_usage_records_input_tokens_check CHECK ((input_tokens >= 0)),
    CONSTRAINT ai_usage_records_latency_ms_check CHECK (((latency_ms IS NULL) OR (latency_ms >= 0))),
    CONSTRAINT ai_usage_records_model_check CHECK ((char_length(model) <= 60)),
    CONSTRAINT ai_usage_records_outcome_check CHECK ((outcome = ANY (ARRAY['passed'::text, 'rewritten'::text, 'blocked'::text]))),
    CONSTRAINT ai_usage_records_output_tokens_check CHECK ((output_tokens >= 0)),
    CONSTRAINT ai_usage_records_session_id_check CHECK (((session_id IS NULL) OR (char_length(session_id) <= 64))),
    CONSTRAINT ai_usage_records_task_check CHECK (((task ~ '^[a-z_]+$'::text) AND (char_length(task) <= 40)))
);

--
-- Name: analytics_identities; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.analytics_identities (
    user_id uuid NOT NULL,
    analytics_id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

--
-- Name: app_config; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.app_config (
    id boolean DEFAULT true NOT NULL,
    text_limits jsonb DEFAULT '{"bio": 100, "body": 3000, "title": 40, "comment": 500, "subtitle": 20, "wish_note": 500, "photo_caption": 20, "version_label": 20, "wish_share_text": 500, "wish_collection_name": 20}'::jsonb NOT NULL,
    soft_delete_retention_days integer DEFAULT 30 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    registration_mode text DEFAULT 'invite_only'::text NOT NULL,
    max_users integer DEFAULT 30 NOT NULL,
    ai_enabled boolean DEFAULT true NOT NULL,
    ai_monthly_budget_usd numeric(8,2) DEFAULT 18 NOT NULL,
    ai_budget_alert_ratio numeric(3,2) DEFAULT 0.8 NOT NULL,
    ai_protection jsonb DEFAULT private.ai_protection_default() NOT NULL,
    max_photos_per_cook integer DEFAULT 10 NOT NULL,
    notification_merge_minutes integer DEFAULT 10 NOT NULL,
    invite_quota integer DEFAULT 10 NOT NULL,
    reaction_push_delay_minutes integer DEFAULT 1 NOT NULL,
    perf_sample_rate numeric(4,3) DEFAULT 1 NOT NULL,
    draft_retention_days integer DEFAULT 30 NOT NULL,
    draft_expiry_not_before timestamp with time zone DEFAULT (now() + '14 days'::interval) NOT NULL,
    errors_seen_at timestamp with time zone,
    CONSTRAINT ai_protection_format CHECK (private.ai_protection_valid(ai_protection)),
    CONSTRAINT app_config_ai_budget_alert_ratio_check CHECK (((ai_budget_alert_ratio >= 0.1) AND (ai_budget_alert_ratio <= (1)::numeric))),
    CONSTRAINT app_config_ai_monthly_budget_usd_check CHECK (((ai_monthly_budget_usd >= (0)::numeric) AND (ai_monthly_budget_usd <= (10000)::numeric))),
    CONSTRAINT app_config_draft_retention_days_check CHECK ((draft_retention_days >= 1)),
    CONSTRAINT app_config_id_check CHECK (id),
    CONSTRAINT app_config_invite_quota_check CHECK (((invite_quota >= 0) AND (invite_quota <= 100))),
    CONSTRAINT app_config_max_photos_per_cook_check CHECK (((max_photos_per_cook >= 1) AND (max_photos_per_cook <= 10))),
    CONSTRAINT app_config_max_users_check CHECK ((max_users >= 1)),
    CONSTRAINT app_config_notification_merge_minutes_check CHECK (((notification_merge_minutes >= 1) AND (notification_merge_minutes <= 1440))),
    CONSTRAINT app_config_perf_sample_rate_check CHECK (((perf_sample_rate >= (0)::numeric) AND (perf_sample_rate <= (1)::numeric))),
    CONSTRAINT app_config_reaction_push_delay_minutes_check CHECK (((reaction_push_delay_minutes >= 1) AND (reaction_push_delay_minutes <= 60))),
    CONSTRAINT app_config_registration_mode_check CHECK ((registration_mode = ANY (ARRAY['invite_only'::text, 'waitlist'::text, 'open'::text]))),
    CONSTRAINT app_config_soft_delete_retention_days_check CHECK (((soft_delete_retention_days >= 1) AND (soft_delete_retention_days <= 365))),
    CONSTRAINT app_config_text_limits_check CHECK (extensions.jsonb_matches_schema('{
      "type": "object",
      "required": ["title", "subtitle", "body", "wish_note", "wish_share_text", "wish_collection_name", "comment", "bio", "version_label", "photo_caption"],
      "additionalProperties": { "type": "integer", "minimum": 1 }
    }'::json, text_limits))
);

--
-- Name: COLUMN app_config.registration_mode; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.app_config.registration_mode IS 'invite_only：只能被邀請；waitlist：候補名單；open：公開註冊';

--
-- Name: COLUMN app_config.max_users; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.app_config.max_users IS '已註冊加上還沒過期的待接受邀請的合計上限';

--
-- Name: COLUMN app_config.invite_quota; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.app_config.invite_quota IS '每人的邀請名額，所有人一起套用';

--
-- Name: background_jobs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.background_jobs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    kind text NOT NULL,
    dedupe_key text NOT NULL,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    requested_by uuid,
    status text DEFAULT 'pending'::text NOT NULL,
    attempts smallint DEFAULT 0 NOT NULL,
    max_attempts smallint DEFAULT 5 NOT NULL,
    run_after timestamp with time zone DEFAULT now() NOT NULL,
    locked_at timestamp with time zone,
    last_error text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT background_jobs_dedupe_key_check CHECK (((char_length(dedupe_key) >= 1) AND (char_length(dedupe_key) <= 60))),
    CONSTRAINT background_jobs_kind_check CHECK ((kind = ANY (ARRAY['organize_cook'::text, 'compare_versions'::text, 'storage_cleanup'::text, 'push'::text, 'seasonal_calendar'::text, 'seasonal_draft'::text, 'seasonal_links'::text, 'dish_review'::text]))),
    CONSTRAINT background_jobs_last_error_check CHECK ((char_length(last_error) <= 40)),
    CONSTRAINT background_jobs_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'running'::text, 'done'::text, 'dead'::text])))
);

--
-- Name: blocks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.blocks (
    user_id uuid NOT NULL,
    blocked_user_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT blocks_check CHECK ((user_id <> blocked_user_id))
);

--
-- Name: calendar_days; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.calendar_days (
    date date NOT NULL,
    solar_term text,
    solar_term_at text,
    lunar_month smallint NOT NULL,
    lunar_day smallint NOT NULL,
    lunar_leap boolean NOT NULL,
    day_off boolean,
    note text,
    CONSTRAINT calendar_days_check CHECK (((solar_term IS NULL) = (solar_term_at IS NULL))),
    CONSTRAINT calendar_days_lunar_day_check CHECK (((lunar_day >= 1) AND (lunar_day <= 30))),
    CONSTRAINT calendar_days_lunar_month_check CHECK (((lunar_month >= 1) AND (lunar_month <= 12))),
    CONSTRAINT calendar_days_note_check CHECK ((char_length(note) <= 100)),
    CONSTRAINT calendar_days_solar_term_at_check CHECK ((solar_term_at ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'::text))
);

--
-- Name: comment_reaction_notices; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.comment_reaction_notices (
    comment_id uuid NOT NULL,
    actor_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

--
-- Name: comment_reactions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.comment_reactions (
    id uuid DEFAULT private.uuid_v7() NOT NULL,
    user_id uuid NOT NULL,
    comment_id uuid NOT NULL,
    kind text DEFAULT 'heart'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT comment_reactions_id_check CHECK (private.is_uuid_v7(id)),
    CONSTRAINT comment_reactions_kind_check CHECK ((kind = 'heart'::text))
);

--
-- Name: cook_diffs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.cook_diffs (
    cook_id uuid NOT NULL,
    compared_to_cook_ids uuid[] DEFAULT '{}'::uuid[] NOT NULL,
    data jsonb NOT NULL,
    ai_distance text,
    model text NOT NULL,
    computed_at timestamp with time zone DEFAULT now() NOT NULL,
    stale boolean DEFAULT false NOT NULL,
    CONSTRAINT cook_diffs_ai_distance_check CHECK ((ai_distance = ANY (ARRAY['same'::text, 'tweak'::text, 'major'::text, 'remix'::text]))),
    CONSTRAINT cook_diffs_data_check CHECK (extensions.jsonb_matches_schema('{
      "type": "object",
      "required": ["schemaVersion", "changes"],
      "additionalProperties": false,
      "properties": {
        "schemaVersion": { "const": 1 },
        "changes": {
          "type": "array",
          "maxItems": 30,
          "items": {
            "type": "object",
            "required": ["op", "label"],
            "additionalProperties": false,
            "properties": {
              "op": { "enum": ["add", "remove", "replace", "more", "less", "technique", "equipment", "other"] },
              "ingredientId": { "type": "string", "minLength": 1, "maxLength": 80 },
              "replacesIngredientId": { "type": "string", "minLength": 1, "maxLength": 80 },
              "techniqueId": { "type": "string", "minLength": 1, "maxLength": 80 },
              "equipmentTypeId": { "type": "string", "minLength": 1, "maxLength": 80 },
              "label": { "type": "string", "minLength": 1, "maxLength": 30 }
            }
          }
        }
      }
    }'::json, data)),
    CONSTRAINT cook_diffs_model_check CHECK ((btrim(model) <> ''::text))
);

--
-- Name: cook_look_invites; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.cook_look_invites (
    cook_id uuid NOT NULL,
    invitee_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    notified_at timestamp with time zone
);

--
-- Name: cook_sources; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.cook_sources (
    id uuid DEFAULT private.uuid_v7() NOT NULL,
    cook_id uuid NOT NULL,
    kind text NOT NULL,
    ancestor_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    source_cook_id uuid,
    CONSTRAINT cook_sources_check CHECK (((kind <> 'ancestor'::text) OR (ancestor_id IS NOT NULL))),
    CONSTRAINT cook_sources_id_check CHECK (private.is_uuid_v7(id)),
    CONSTRAINT cook_sources_kind_check CHECK ((kind = ANY (ARRAY['ancestor'::text, 'uses'::text, 'continue'::text, 'adopt'::text]))),
    CONSTRAINT cook_sources_not_self CHECK ((source_cook_id IS DISTINCT FROM cook_id)),
    CONSTRAINT cook_sources_shape CHECK ((((kind = 'ancestor'::text) AND (ancestor_id IS NOT NULL) AND (source_cook_id IS NULL)) OR ((kind = 'uses'::text) AND (ancestor_id IS NULL)) OR ((kind = ANY (ARRAY['continue'::text, 'adopt'::text])) AND (ancestor_id IS NULL) AND (source_cook_id IS NOT NULL))))
);

--
-- Name: dict_calendar; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.dict_calendar (
    id boolean DEFAULT true NOT NULL,
    data jsonb NOT NULL,
    CONSTRAINT dict_calendar_data_check CHECK (private.calendar_valid(data)),
    CONSTRAINT dict_calendar_id_check CHECK (id)
);

--
-- Name: dict_equipment_types; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.dict_equipment_types (
    id text NOT NULL,
    name text NOT NULL,
    aliases text[] DEFAULT '{}'::text[] NOT NULL,
    category text NOT NULL,
    deprecated boolean DEFAULT false NOT NULL,
    replaced_by text,
    CONSTRAINT dict_equipment_types_aliases_check CHECK ((''::text <> ALL (aliases))),
    CONSTRAINT dict_equipment_types_category_check CHECK ((category = ANY (ARRAY['heat-source'::text, 'cookware'::text, 'appliance'::text, 'blending'::text, 'knife-prep'::text, 'special'::text, 'measuring'::text, 'baking'::text]))),
    CONSTRAINT dict_equipment_types_id_check CHECK (private.is_dict_id(id)),
    CONSTRAINT dict_equipment_types_name_check CHECK ((btrim(name) <> ''::text))
);

--
-- Name: dict_ingredient_guides; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.dict_ingredient_guides (
    name text NOT NULL,
    data jsonb NOT NULL,
    CONSTRAINT dict_ingredient_guides_check CHECK (((data ->> 'name'::text) = name)),
    CONSTRAINT dict_ingredient_guides_data_check CHECK (private.ingredient_guide_valid(data)),
    CONSTRAINT dict_ingredient_guides_data_check1 CHECK ((COALESCE((data #>> '{photos,0,kind}'::text[]), 'market'::text) = 'market'::text))
);

--
-- Name: dict_ingredients; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.dict_ingredients (
    id text NOT NULL,
    name text NOT NULL,
    aliases text[] DEFAULT '{}'::text[] NOT NULL,
    family text NOT NULL,
    category text NOT NULL,
    season_months smallint[] DEFAULT '{}'::smallint[] NOT NULL,
    deprecated boolean DEFAULT false NOT NULL,
    replaced_by text,
    CONSTRAINT dict_ingredients_aliases_check CHECK ((''::text <> ALL (aliases))),
    CONSTRAINT dict_ingredients_category_check CHECK ((category = ANY (ARRAY['vegetable'::text, 'fruit'::text, 'mushroom'::text, 'meat'::text, 'poultry'::text, 'seafood'::text, 'egg'::text, 'dairy'::text, 'tofu-bean'::text, 'grain'::text, 'noodle'::text, 'seasoning'::text, 'sauce'::text, 'spice'::text, 'herb'::text, 'oil'::text, 'nut-seed'::text, 'dried-goods'::text, 'processed'::text, 'beverage'::text, 'other'::text]))),
    CONSTRAINT dict_ingredients_family_check CHECK (private.is_dict_id(family)),
    CONSTRAINT dict_ingredients_id_check CHECK (private.is_dict_id(id)),
    CONSTRAINT dict_ingredients_name_check CHECK ((btrim(name) <> ''::text)),
    CONSTRAINT dict_ingredients_season_months_check CHECK ((season_months <@ ARRAY[(1)::smallint, (2)::smallint, (3)::smallint, (4)::smallint, (5)::smallint, (6)::smallint, (7)::smallint, (8)::smallint, (9)::smallint, (10)::smallint, (11)::smallint, (12)::smallint]))
);

--
-- Name: dict_techniques; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.dict_techniques (
    id text NOT NULL,
    name text NOT NULL,
    aliases text[] DEFAULT '{}'::text[] NOT NULL,
    technique_group text NOT NULL,
    deprecated boolean DEFAULT false NOT NULL,
    replaced_by text,
    CONSTRAINT dict_techniques_aliases_check CHECK ((''::text <> ALL (aliases))),
    CONSTRAINT dict_techniques_id_check CHECK (private.is_dict_id(id)),
    CONSTRAINT dict_techniques_name_check CHECK ((btrim(name) <> ''::text)),
    CONSTRAINT dict_techniques_technique_group_check CHECK ((technique_group = ANY (ARRAY['heat'::text, 'no-heat'::text, 'time-temp'::text])))
);

--
-- Name: dict_version; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.dict_version (
    id boolean DEFAULT true NOT NULL,
    version text NOT NULL,
    imported_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT dict_version_id_check CHECK (id)
);

--
-- Name: dishes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.dishes (
    id text NOT NULL,
    origin text NOT NULL,
    name text NOT NULL,
    aliases text[] DEFAULT '{}'::text[] NOT NULL,
    relative_ids text[] DEFAULT '{}'::text[] NOT NULL,
    season_months smallint[] DEFAULT '{}'::smallint[] NOT NULL,
    match_terms text[] NOT NULL,
    deprecated boolean DEFAULT false NOT NULL,
    replaced_by text,
    emerged_from_version_id uuid,
    CONSTRAINT dishes_aliases_check CHECK ((''::text <> ALL (aliases))),
    CONSTRAINT dishes_emerged_from_check CHECK (((origin = 'emerged'::text) OR (emerged_from_version_id IS NULL))),
    CONSTRAINT dishes_id_check CHECK (private.is_dict_id(id)),
    CONSTRAINT dishes_name_check CHECK ((btrim(name) <> ''::text)),
    CONSTRAINT dishes_origin_check CHECK ((origin = ANY (ARRAY['dictionary'::text, 'emerged'::text]))),
    CONSTRAINT dishes_season_months_check CHECK ((season_months <@ ARRAY[(1)::smallint, (2)::smallint, (3)::smallint, (4)::smallint, (5)::smallint, (6)::smallint, (7)::smallint, (8)::smallint, (9)::smallint, (10)::smallint, (11)::smallint, (12)::smallint]))
);

--
-- Name: entitlements; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.entitlements (
    user_id uuid NOT NULL,
    plan text DEFAULT 'free'::text NOT NULL,
    valid_until timestamp with time zone,
    fair_use_override jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT entitlements_fair_use_override_check CHECK (((fair_use_override IS NULL) OR extensions.jsonb_matches_schema('{
        "type": "object",
        "properties": {
          "daily_usd": { "type": "number", "minimum": 0 },
          "monthly_usd": { "type": "number", "minimum": 0 }
        },
        "additionalProperties": false
      }'::json, fair_use_override))),
    CONSTRAINT entitlements_plan_check CHECK ((plan = ANY (ARRAY['free'::text, 'plus'::text])))
);

--
-- Name: error_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.error_logs (
    id uuid DEFAULT private.uuid_v7() NOT NULL,
    source text NOT NULL,
    kind text NOT NULL,
    location text NOT NULL,
    severity text NOT NULL,
    app_version text,
    platform text,
    analytics_id uuid,
    count integer DEFAULT 1 NOT NULL,
    first_at timestamp with time zone DEFAULT now() NOT NULL,
    last_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT error_logs_app_version_check CHECK ((char_length(app_version) <= 32)),
    CONSTRAINT error_logs_count_check CHECK ((count >= 1)),
    CONSTRAINT error_logs_kind_check CHECK ((kind ~ '^[a-z0-9_]{1,64}$'::text)),
    CONSTRAINT error_logs_location_check CHECK (((char_length(location) >= 1) AND (char_length(location) <= 100))),
    CONSTRAINT error_logs_platform_check CHECK ((platform = ANY (ARRAY['ios'::text, 'android'::text, 'desktop'::text]))),
    CONSTRAINT error_logs_severity_check CHECK ((severity = ANY (ARRAY['info'::text, 'warning'::text, 'critical'::text]))),
    CONSTRAINT error_logs_source_check CHECK ((source = ANY (ARRAY['client'::text, 'edge_function'::text, 'cron'::text, 'backup'::text])))
);

--
-- Name: feedback; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.feedback (
    id uuid NOT NULL,
    user_id uuid NOT NULL,
    kind text NOT NULL,
    message text NOT NULL,
    screenshot_count integer DEFAULT 0 NOT NULL,
    app_version text NOT NULL,
    platform text NOT NULL,
    installed boolean NOT NULL,
    status text DEFAULT 'new'::text NOT NULL,
    reply text,
    handled_at timestamp with time zone,
    screenshots_deleted_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT feedback_app_version_check CHECK (((char_length(app_version) >= 1) AND (char_length(app_version) <= 32))),
    CONSTRAINT feedback_id_check CHECK (private.is_uuid_v7(id)),
    CONSTRAINT feedback_kind_check CHECK ((kind = ANY (ARRAY['bug'::text, 'idea'::text]))),
    CONSTRAINT feedback_message_check CHECK (((char_length(message) >= 1) AND (char_length(message) <= 1000))),
    CONSTRAINT feedback_platform_check CHECK ((platform = ANY (ARRAY['ios'::text, 'android'::text, 'desktop'::text]))),
    CONSTRAINT feedback_reply_check CHECK (((reply IS NULL) OR ((char_length(reply) >= 1) AND (char_length(reply) <= 300)))),
    CONSTRAINT feedback_screenshot_count_check CHECK (((screenshot_count >= 0) AND (screenshot_count <= 3))),
    CONSTRAINT feedback_status_check CHECK ((status = ANY (ARRAY['new'::text, 'done'::text])))
);

--
-- Name: friend_code_lookups; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.friend_code_lookups (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

--
-- Name: friend_code_lookups_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.friend_code_lookups ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.friend_code_lookups_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

--
-- Name: friend_codes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.friend_codes (
    user_id uuid NOT NULL,
    code text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT friend_codes_code_check CHECK ((code ~ '^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$'::text))
);

--
-- Name: friend_preferences; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.friend_preferences (
    user_id uuid NOT NULL,
    friend_id uuid NOT NULL,
    mute_feed boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    mute_look_invites boolean DEFAULT false NOT NULL,
    CONSTRAINT friend_preferences_check CHECK ((user_id <> friend_id))
);

--
-- Name: friend_request_declines; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.friend_request_declines (
    requester_id uuid NOT NULL,
    target_id uuid NOT NULL,
    declined_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT friend_request_declines_check CHECK ((requester_id <> target_id))
);

--
-- Name: friend_request_waiting; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.friend_request_waiting (
    requester_id uuid NOT NULL,
    target_id uuid NOT NULL,
    requested_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    CONSTRAINT friend_request_waiting_check CHECK ((requester_id <> target_id))
);

--
-- Name: friend_suggestion_dismissals; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.friend_suggestion_dismissals (
    user_id uuid NOT NULL,
    dismissed_user_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT friend_suggestion_dismissals_check CHECK ((user_id <> dismissed_user_id))
);

--
-- Name: friendships; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.friendships (
    id uuid DEFAULT private.uuid_v7() NOT NULL,
    user_low_id uuid NOT NULL,
    user_high_id uuid NOT NULL,
    status text NOT NULL,
    requested_by uuid NOT NULL,
    via text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    accepted_at timestamp with time zone,
    CONSTRAINT friendships_check CHECK ((user_low_id < user_high_id)),
    CONSTRAINT friendships_check1 CHECK (((requested_by = user_low_id) OR (requested_by = user_high_id))),
    CONSTRAINT friendships_check2 CHECK (((status = 'accepted'::text) = (accepted_at IS NOT NULL))),
    CONSTRAINT friendships_id_check CHECK (private.is_uuid_v7(id)),
    CONSTRAINT friendships_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'accepted'::text]))),
    CONSTRAINT friendships_via_check CHECK ((via = ANY (ARRAY['invite'::text, 'friend_code'::text, 'suggestion'::text])))
);

--
-- Name: invite_code_attempts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.invite_code_attempts (
    source_hash text NOT NULL,
    failed_count integer DEFAULT 0 NOT NULL,
    last_failed_at timestamp with time zone,
    locked_until timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT invite_code_attempts_failed_count_check CHECK ((failed_count >= 0)),
    CONSTRAINT invite_code_attempts_source_hash_check CHECK ((source_hash ~ '^[0-9a-f]{64}$'::text))
);

--
-- Name: invites; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.invites (
    id uuid NOT NULL,
    note text,
    plan text DEFAULT 'free'::text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    invited_by uuid,
    befriend_inviter boolean DEFAULT true NOT NULL,
    expires_at timestamp with time zone DEFAULT (now() + '14 days'::interval) NOT NULL,
    link_regenerated_at timestamp with time zone,
    accepted_at timestamp with time zone,
    accepted_user_id uuid,
    accepted_via text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    code_hash text,
    code_expires_at timestamp with time zone,
    counts_toward_quota boolean DEFAULT true NOT NULL,
    token text,
    CONSTRAINT invites_accepted_via_check CHECK ((accepted_via = ANY (ARRAY['password'::text, 'google'::text]))),
    CONSTRAINT invites_check1 CHECK (((status = 'accepted'::text) = (accepted_at IS NOT NULL))),
    CONSTRAINT invites_check2 CHECK (((code_hash IS NULL) = (code_expires_at IS NULL))),
    CONSTRAINT invites_code_hash_check CHECK (((code_hash IS NULL) OR (code_hash ~ '^[0-9a-f]{64}$'::text))),
    CONSTRAINT invites_id_check CHECK (private.is_uuid_v7(id)),
    CONSTRAINT invites_note_check CHECK (((note IS NULL) OR (char_length(note) <= 100))),
    CONSTRAINT invites_plan_check CHECK ((plan = ANY (ARRAY['free'::text, 'plus'::text]))),
    CONSTRAINT invites_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'accepted'::text, 'revoked'::text]))),
    CONSTRAINT invites_token_check CHECK (((token IS NULL) OR (char_length(token) >= 32))),
    CONSTRAINT invites_token_only_pending CHECK (((status = 'pending'::text) = (token IS NOT NULL)))
);

--
-- Name: COLUMN invites.counts_toward_quota; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.invites.counts_toward_quota IS '使用者發的為 true（占發邀請的人的名額）；管理員在後台發的為 false';

--
-- Name: COLUMN invites.token; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.invites.token IS '邀請連結本身，只有發的人讀得到（經 my_invites）；accepted 或 revoked 後清掉';

--
-- Name: join_request_attempts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.join_request_attempts (
    id uuid DEFAULT private.uuid_v7() NOT NULL,
    source_hash text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT join_request_attempts_id_check CHECK (private.is_uuid_v7(id)),
    CONSTRAINT join_request_attempts_source_hash_check CHECK (((char_length(source_hash) >= 1) AND (char_length(source_hash) <= 128)))
);

--
-- Name: join_requests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.join_requests (
    id uuid DEFAULT private.uuid_v7() NOT NULL,
    owner_user_id uuid NOT NULL,
    cook_id uuid,
    name text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    invite_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT join_requests_id_check CHECK (private.is_uuid_v7(id)),
    CONSTRAINT join_requests_name_check CHECK ((((char_length(name) >= 1) AND (char_length(name) <= 20)) AND (name = btrim(name)))),
    CONSTRAINT join_requests_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'invited'::text, 'dismissed'::text])))
);

--
-- Name: perf_daily; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.perf_daily (
    day date NOT NULL,
    build_id text NOT NULL,
    screen text NOT NULL,
    platform text NOT NULL,
    metric text NOT NULL,
    sample_count integer NOT NULL,
    p50 double precision NOT NULL,
    p75 double precision NOT NULL,
    p95 double precision NOT NULL,
    CONSTRAINT perf_daily_sample_count_check CHECK ((sample_count >= 1))
);

--
-- Name: perf_samples; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.perf_samples (
    id uuid NOT NULL,
    metric text NOT NULL,
    value double precision NOT NULL,
    rating text NOT NULL,
    screen text NOT NULL,
    source text NOT NULL,
    wait_ms integer,
    paint_ms integer,
    cached boolean,
    app_version text NOT NULL,
    build_id text DEFAULT ''::text NOT NULL,
    platform text NOT NULL,
    installed boolean NOT NULL,
    network text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT perf_samples_app_version_check CHECK (((char_length(app_version) >= 1) AND (char_length(app_version) <= 32))),
    CONSTRAINT perf_samples_build_id_check CHECK ((build_id ~ '^[0-9a-f]{0,40}$'::text)),
    CONSTRAINT perf_samples_check CHECK (((metric = ANY (ARRAY['app_ready'::text, 'nav'::text])) = ((wait_ms IS NOT NULL) AND (paint_ms IS NOT NULL) AND (cached IS NOT NULL)))),
    CONSTRAINT perf_samples_metric_check CHECK ((metric = ANY (ARRAY['app_ready'::text, 'nav'::text, 'lcp'::text, 'inp'::text, 'cls'::text, 'fcp'::text, 'ttfb'::text, 'screen_inp'::text, 'screen_cls'::text]))),
    CONSTRAINT perf_samples_network_check CHECK ((network = ANY (ARRAY['slow-2g'::text, '2g'::text, '3g'::text, '4g'::text]))),
    CONSTRAINT perf_samples_paint_ms_check CHECK (((paint_ms >= 0) AND (paint_ms <= 600000))),
    CONSTRAINT perf_samples_platform_check CHECK ((platform = ANY (ARRAY['ios'::text, 'android'::text, 'desktop'::text]))),
    CONSTRAINT perf_samples_rating_check CHECK ((rating = ANY (ARRAY['good'::text, 'fair'::text, 'poor'::text]))),
    CONSTRAINT perf_samples_screen_check CHECK ((screen ~ '^[a-z_]{1,32}$'::text)),
    CONSTRAINT perf_samples_source_check CHECK ((source = ANY (ARRAY['cold'::text, 'nav'::text, 'foreground'::text, 'bfcache'::text]))),
    CONSTRAINT perf_samples_value_check CHECK (((value >= (0)::double precision) AND (value <= (600000)::double precision))),
    CONSTRAINT perf_samples_wait_ms_check CHECK (((wait_ms >= 0) AND (wait_ms <= 600000)))
);

--
-- Name: photos; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.photos (
    id uuid NOT NULL,
    user_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    owner_type text NOT NULL,
    owner_id uuid NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    storage_path text NOT NULL,
    feed_path text NOT NULL,
    thumb_path text NOT NULL,
    width integer NOT NULL,
    height integer NOT NULL,
    taken_at timestamp with time zone,
    caption text,
    edit jsonb,
    CONSTRAINT photos_caption_check CHECK ((btrim(caption) <> ''::text)),
    CONSTRAINT photos_caption_only_cook CHECK (((caption IS NULL) OR (owner_type = 'cook'::text))),
    CONSTRAINT photos_edit_check CHECK (((edit IS NULL) OR extensions.jsonb_matches_schema(private.photo_edit_schema(), edit))),
    CONSTRAINT photos_edit_only_cook CHECK (((edit IS NULL) OR (owner_type = 'cook'::text))),
    CONSTRAINT photos_height_check CHECK (((height >= 1) AND (height <= 4000))),
    CONSTRAINT photos_id_check CHECK (private.is_uuid_v7(id)),
    CONSTRAINT photos_owner_type_check CHECK ((owner_type = ANY (ARRAY['cook'::text, 'avatar'::text]))),
    CONSTRAINT photos_paths_match CHECK (
CASE owner_type
    WHEN 'avatar'::text THEN ((owner_id = user_id) AND (storage_path = (((('users/'::text || user_id) || '/avatar/'::text) || id) || '.webp'::text)) AND (feed_path = storage_path) AND (thumb_path = storage_path))
    ELSE ((storage_path = (((('users/'::text || user_id) || '/'::text) || id) || '.webp'::text)) AND (feed_path = (((('users/'::text || user_id) || '/'::text) || id) || '_feed.webp'::text)) AND (thumb_path = (((('users/'::text || user_id) || '/'::text) || id) || '_thumb.webp'::text)))
END),
    CONSTRAINT photos_sort_order_check CHECK ((sort_order >= 0)),
    CONSTRAINT photos_width_check CHECK (((width >= 1) AND (width <= 4000)))
);

--
-- Name: posts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.posts (
    id uuid NOT NULL,
    kind text NOT NULL,
    author_id uuid,
    venue_user_id uuid,
    visibility text NOT NULL,
    dish_id text,
    published_at timestamp with time zone NOT NULL,
    deleted_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT posts_id_check CHECK (((kind = 'member_joined'::text) OR private.is_uuid_v7(id))),
    CONSTRAINT posts_kind_check CHECK ((kind = ANY (ARRAY['cook'::text, 'wish'::text, 'member_joined'::text, 'seasonal'::text]))),
    CONSTRAINT posts_seasonal_check CHECK (((kind <> 'seasonal'::text) OR ((author_id IS NULL) AND (venue_user_id IS NULL) AND (visibility = 'friends'::text)))),
    CONSTRAINT posts_visibility_check CHECK ((visibility = ANY (ARRAY['friends'::text, 'private'::text])))
);

--
-- Name: product_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.product_events (
    id uuid DEFAULT private.uuid_v7() NOT NULL,
    analytics_id uuid NOT NULL,
    session_id uuid NOT NULL,
    name text NOT NULL,
    screen text,
    props jsonb DEFAULT '{"schemaVersion": 1}'::jsonb NOT NULL,
    app_version text NOT NULL,
    platform text NOT NULL,
    installed boolean NOT NULL,
    at timestamp with time zone NOT NULL,
    CONSTRAINT product_events_app_version_check CHECK (((char_length(app_version) >= 1) AND (char_length(app_version) <= 32))),
    CONSTRAINT product_events_name_check CHECK ((name = ANY (private.product_event_names()))),
    CONSTRAINT product_events_platform_check CHECK ((platform = ANY (ARRAY['ios'::text, 'android'::text, 'desktop'::text]))),
    CONSTRAINT product_events_props_check CHECK (extensions.jsonb_matches_schema('{
      "type": "object",
      "required": ["schemaVersion"],
      "properties": {"schemaVersion": {"const": 1}},
      "additionalProperties": {"oneOf": [{"type": "string", "maxLength": 32}, {"type": "integer"}, {"type": "boolean"}]},
      "maxProperties": 20
    }'::json, props)),
    CONSTRAINT product_events_screen_check CHECK ((screen ~ '^[a-z_]{1,32}$'::text))
);

--
-- Name: product_metrics_monthly; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.product_metrics_monthly (
    month text NOT NULL,
    metric text NOT NULL,
    segment text DEFAULT ''::text NOT NULL,
    value numeric NOT NULL,
    sample_size integer NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT product_metrics_monthly_metric_check CHECK ((metric ~ '^[a-z_.:]{1,64}$'::text)),
    CONSTRAINT product_metrics_monthly_month_check CHECK ((month ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$'::text)),
    CONSTRAINT product_metrics_monthly_sample_size_check CHECK ((sample_size >= 0)),
    CONSTRAINT product_metrics_monthly_segment_check CHECK ((segment ~ '^[a-z_:]{0,32}$'::text))
);

--
-- Name: push_subscriptions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.push_subscriptions (
    id uuid DEFAULT private.uuid_v7() NOT NULL,
    user_id uuid NOT NULL,
    endpoint text NOT NULL,
    p256dh text NOT NULL,
    auth_secret text NOT NULL,
    platform text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    last_success_at timestamp with time zone,
    failure_count integer DEFAULT 0 NOT NULL,
    session_id uuid,
    CONSTRAINT push_subscriptions_auth_secret_check CHECK (((length(auth_secret) >= 10) AND (length(auth_secret) <= 100))),
    CONSTRAINT push_subscriptions_endpoint_check CHECK (((endpoint ~~ 'https://%'::text) AND (length(endpoint) <= 2000))),
    CONSTRAINT push_subscriptions_failure_count_check CHECK ((failure_count >= 0)),
    CONSTRAINT push_subscriptions_id_check CHECK (private.is_uuid_v7(id)),
    CONSTRAINT push_subscriptions_p256dh_check CHECK (((length(p256dh) >= 40) AND (length(p256dh) <= 200))),
    CONSTRAINT push_subscriptions_platform_check CHECK ((platform = ANY (ARRAY['ios'::text, 'android'::text, 'desktop'::text])))
);

--
-- Name: reaction_notices; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.reaction_notices (
    post_id uuid NOT NULL,
    actor_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

--
-- Name: reactions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.reactions (
    id uuid DEFAULT private.uuid_v7() NOT NULL,
    user_id uuid NOT NULL,
    post_id uuid NOT NULL,
    kind text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT reactions_id_check CHECK (private.is_uuid_v7(id)),
    CONSTRAINT reactions_kind_check CHECK ((kind = ANY (ARRAY['yummy'::text, 'want_to_learn'::text, 'amazing'::text, 'fire'::text, 'drooling'::text, 'heart_eyes'::text, 'love'::text, 'warm'::text, 'chef_kiss'::text, 'perfect_score'::text, 'thumbs_up'::text, 'wow'::text, 'lol'::text, 'pretty'::text, 'cheers'::text, 'goes_with_rice'::text, 'spicy'::text, 'want_to_eat'::text, 'comfort_food'::text, 'bento'::text, 'hug'::text, 'well_done'::text, 'thanks'::text, 'cool'::text, 'garlic'::text, 'onion'::text, 'egg'::text, 'tomato'::text, 'leafy_greens'::text, 'mushroom'::text, 'meat'::text, 'shrimp'::text, 'fish'::text, 'drumstick'::text, 'potato'::text, 'carrot'::text, 'corn'::text, 'broccoli'::text, 'cheese'::text, 'herb'::text, 'celebrate'::text, 'heart_orange'::text, 'heart_yellow'::text, 'heart_green'::text, 'heart_blue'::text, 'heart_purple'::text, 'heart_brown'::text, 'heart_black'::text])))
);

--
-- Name: seasonal_cards; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.seasonal_cards (
    id uuid DEFAULT private.uuid_v7() NOT NULL,
    year smallint NOT NULL,
    month smallint NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    source text NOT NULL,
    title text NOT NULL,
    body text NOT NULL,
    edited_at timestamp with time zone,
    published_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT seasonal_cards_body_check CHECK (((btrim(body) <> ''::text) AND (char_length(body) <= 200))),
    CONSTRAINT seasonal_cards_check CHECK (((status = 'published'::text) = (published_at IS NOT NULL))),
    CONSTRAINT seasonal_cards_id_check CHECK (private.is_uuid_v7(id)),
    CONSTRAINT seasonal_cards_month_check CHECK (((month >= 1) AND (month <= 12))),
    CONSTRAINT seasonal_cards_source_check CHECK ((source = ANY (ARRAY['ai'::text, 'template'::text]))),
    CONSTRAINT seasonal_cards_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'published'::text]))),
    CONSTRAINT seasonal_cards_title_check CHECK (((btrim(title) <> ''::text) AND (char_length(title) <= 20))),
    CONSTRAINT seasonal_cards_year_check CHECK (((year >= 2026) AND (year <= 2100)))
);

--
-- Name: seasonal_links; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.seasonal_links (
    id uuid DEFAULT private.uuid_v7() NOT NULL,
    year smallint NOT NULL,
    month smallint NOT NULL,
    item_name text NOT NULL,
    url text NOT NULL,
    title text NOT NULL,
    source text NOT NULL,
    published_month text,
    "position" smallint NOT NULL,
    hidden_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT seasonal_links_id_check CHECK (private.is_uuid_v7(id)),
    CONSTRAINT seasonal_links_item_name_check CHECK ((btrim(item_name) <> ''::text)),
    CONSTRAINT seasonal_links_month_check CHECK (((month >= 1) AND (month <= 12))),
    CONSTRAINT seasonal_links_position_check CHECK ((("position" >= 1) AND ("position" <= 3))),
    CONSTRAINT seasonal_links_published_month_check CHECK ((published_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'::text)),
    CONSTRAINT seasonal_links_source_check CHECK ((source = ANY (ARRAY['fae'::text, 'kmweb'::text, 'agriharvest'::text, 'newsmarket'::text, 'foodnext'::text, 'smiletaiwan'::text]))),
    CONSTRAINT seasonal_links_title_check CHECK (((btrim(title) <> ''::text) AND (char_length(title) <= 200))),
    CONSTRAINT seasonal_links_url_check CHECK (((url ~ '^https://'::text) AND (char_length(url) <= 1000))),
    CONSTRAINT seasonal_links_year_check CHECK (((year >= 2026) AND (year <= 2100)))
);

--
-- Name: unmatched_dish_names; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.unmatched_dish_names (
    name_key text NOT NULL,
    name text NOT NULL,
    user_count integer NOT NULL,
    cook_count integer NOT NULL,
    last_seen_at timestamp with time zone NOT NULL,
    review_status text DEFAULT 'new'::text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    suggested_name text,
    CONSTRAINT unmatched_dish_names_cook_count_check CHECK ((cook_count >= 1)),
    CONSTRAINT unmatched_dish_names_name_key_check CHECK (((name_key = lower(btrim(name_key))) AND (name_key <> ''::text))),
    CONSTRAINT unmatched_dish_names_review_status_check CHECK ((review_status = ANY (ARRAY['new'::text, 'seen'::text, 'skip'::text]))),
    CONSTRAINT unmatched_dish_names_user_count_check CHECK ((user_count >= 1))
);

--
-- Name: user_identities; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_identities (
    user_id uuid NOT NULL,
    display_name text DEFAULT '我'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    bio text,
    CONSTRAINT user_identities_bio_check CHECK (((bio IS NULL) OR (btrim(bio) <> ''::text))),
    CONSTRAINT user_identities_display_name_check CHECK (((char_length(btrim(display_name)) >= 1) AND (char_length(btrim(display_name)) <= 20)))
);

--
-- Name: user_profiles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_profiles (
    user_id uuid NOT NULL,
    role text DEFAULT 'user'::text NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    ai_paused boolean DEFAULT false NOT NULL,
    last_active_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    invite_id uuid,
    CONSTRAINT user_profiles_role_check CHECK ((role = ANY (ARRAY['user'::text, 'system_admin'::text]))),
    CONSTRAINT user_profiles_status_check CHECK ((status = ANY (ARRAY['active'::text, 'suspended'::text])))
);

--
-- Name: user_settings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_settings (
    user_id uuid NOT NULL,
    analytics_opt_out boolean DEFAULT false NOT NULL,
    onboarding_completed_steps text[] DEFAULT '{}'::text[] NOT NULL,
    onboarding_completed_at timestamp with time zone,
    seen_hints text[] DEFAULT '{}'::text[] NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    timezone text DEFAULT 'Asia/Taipei'::text NOT NULL,
    default_visibility text DEFAULT 'friends'::text NOT NULL,
    share_wish_by_default boolean DEFAULT true NOT NULL,
    notify jsonb DEFAULT '{"schemaVersion": 1}'::jsonb NOT NULL,
    notifications_seen_at timestamp with time zone,
    feed_order text DEFAULT 'time'::text NOT NULL,
    suggest_me boolean DEFAULT true NOT NULL,
    show_suggestions boolean DEFAULT true NOT NULL,
    invite_card jsonb DEFAULT '{"appearances": 0, "schemaVersion": 1}'::jsonb NOT NULL,
    feed_recap_seen_at timestamp with time zone,
    prompt_cards jsonb DEFAULT '{"schemaVersion": 1}'::jsonb NOT NULL,
    feed_seen_at timestamp with time zone,
    feed_seen_post_id uuid,
    suggestion_card jsonb DEFAULT '{"appearances": 0, "schemaVersion": 1}'::jsonb NOT NULL,
    suggestions_seen_at timestamp with time zone,
    CONSTRAINT user_settings_default_visibility_check CHECK ((default_visibility = ANY (ARRAY['friends'::text, 'private'::text]))),
    CONSTRAINT user_settings_feed_order_check CHECK ((feed_order = ANY (ARRAY['related'::text, 'time'::text]))),
    CONSTRAINT user_settings_invite_card_check CHECK (extensions.jsonb_matches_schema('{
        "type": "object",
        "additionalProperties": false,
        "required": ["schemaVersion", "appearances"],
        "properties": {
          "schemaVersion": {"const": 1},
          "appearances": {"type": "integer", "minimum": 0, "maximum": 3},
          "shownAt": {"type": "string"},
          "closedAt": {"type": "string"}
        }
      }'::json, invite_card)),
    CONSTRAINT user_settings_notify_check CHECK (extensions.jsonb_matches_schema('{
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
    "seasonal_card": { "type": "boolean" },
    "join_request": { "type": "boolean" },
    "first_share": { "type": "boolean" }
  }
}'::json, notify)),
    CONSTRAINT user_settings_prompt_cards_check CHECK (extensions.jsonb_matches_schema('{
        "type": "object",
        "additionalProperties": false,
        "required": ["schemaVersion"],
        "properties": {
          "schemaVersion": {"const": 1},
          "opens": {"type": "integer", "minimum": 0, "maximum": 3},
          "openedAt": {"type": "string"},
          "install": {"$ref": "#/$defs/card"},
          "push": {"$ref": "#/$defs/card"}
        },
        "$defs": {
          "card": {
            "type": "object",
            "additionalProperties": false,
            "required": ["appearances"],
            "properties": {
              "appearances": {"type": "integer", "minimum": 0, "maximum": 2},
              "shownAt": {"type": "string"},
              "closedAt": {"type": "string"}
            }
          }
        }
      }'::json, prompt_cards)),
    CONSTRAINT user_settings_suggestion_card_check CHECK (extensions.jsonb_matches_schema('{
        "type": "object",
        "additionalProperties": false,
        "required": ["schemaVersion", "appearances"],
        "properties": {
          "schemaVersion": {"const": 1},
          "appearances": {"type": "integer", "minimum": 0, "maximum": 3},
          "shownAt": {"type": "string"},
          "closedAt": {"type": "string"}
        }
      }'::json, suggestion_card))
);

--
-- Name: wish_collection_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.wish_collection_items (
    collection_id uuid NOT NULL,
    wish_id uuid NOT NULL,
    user_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

--
-- Name: dish_name_suggestions dish_name_suggestions_pkey; Type: CONSTRAINT; Schema: private; Owner: -
--

ALTER TABLE ONLY private.dish_name_suggestions
    ADD CONSTRAINT dish_name_suggestions_pkey PRIMARY KEY (name_key);

--
-- Name: first_share_notified first_share_notified_pkey; Type: CONSTRAINT; Schema: private; Owner: -
--

ALTER TABLE ONLY private.first_share_notified
    ADD CONSTRAINT first_share_notified_pkey PRIMARY KEY (user_id);

--
-- Name: match_items match_items_cook_id_key; Type: CONSTRAINT; Schema: private; Owner: -
--

ALTER TABLE ONLY private.match_items
    ADD CONSTRAINT match_items_cook_id_key UNIQUE (cook_id);

--
-- Name: match_items match_items_wish_id_key; Type: CONSTRAINT; Schema: private; Owner: -
--

ALTER TABLE ONLY private.match_items
    ADD CONSTRAINT match_items_wish_id_key UNIQUE (wish_id);

--
-- Name: version_dish_objections version_dish_objections_pkey; Type: CONSTRAINT; Schema: private; Owner: -
--

ALTER TABLE ONLY private.version_dish_objections
    ADD CONSTRAINT version_dish_objections_pkey PRIMARY KEY (version_id);

--
-- Name: version_suggested_names version_suggested_names_pkey; Type: CONSTRAINT; Schema: private; Owner: -
--

ALTER TABLE ONLY private.version_suggested_names
    ADD CONSTRAINT version_suggested_names_pkey PRIMARY KEY (version_id);

--
-- Name: admin_audit_logs admin_audit_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.admin_audit_logs
    ADD CONSTRAINT admin_audit_logs_pkey PRIMARY KEY (id);

--
-- Name: ai_rate_counters ai_rate_counters_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ai_rate_counters
    ADD CONSTRAINT ai_rate_counters_pkey PRIMARY KEY (user_id, bucket, window_start);

--
-- Name: ai_spend_monthly ai_spend_monthly_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ai_spend_monthly
    ADD CONSTRAINT ai_spend_monthly_pkey PRIMARY KEY (id);

--
-- Name: ai_usage_alerts ai_usage_alerts_dedupe_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ai_usage_alerts
    ADD CONSTRAINT ai_usage_alerts_dedupe_key_key UNIQUE (dedupe_key);

--
-- Name: ai_usage_alerts ai_usage_alerts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ai_usage_alerts
    ADD CONSTRAINT ai_usage_alerts_pkey PRIMARY KEY (id);

--
-- Name: ai_usage_records ai_usage_records_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ai_usage_records
    ADD CONSTRAINT ai_usage_records_pkey PRIMARY KEY (id);

--
-- Name: analytics_identities analytics_identities_analytics_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.analytics_identities
    ADD CONSTRAINT analytics_identities_analytics_id_key UNIQUE (analytics_id);

--
-- Name: analytics_identities analytics_identities_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.analytics_identities
    ADD CONSTRAINT analytics_identities_pkey PRIMARY KEY (user_id);

--
-- Name: ancestors ancestors_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ancestors
    ADD CONSTRAINT ancestors_key_key UNIQUE (key);

--
-- Name: ancestors ancestors_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ancestors
    ADD CONSTRAINT ancestors_pkey PRIMARY KEY (id);

--
-- Name: app_config app_config_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.app_config
    ADD CONSTRAINT app_config_pkey PRIMARY KEY (id);

--
-- Name: background_jobs background_jobs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.background_jobs
    ADD CONSTRAINT background_jobs_pkey PRIMARY KEY (id);

--
-- Name: blocks blocks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.blocks
    ADD CONSTRAINT blocks_pkey PRIMARY KEY (user_id, blocked_user_id);

--
-- Name: calendar_days calendar_days_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.calendar_days
    ADD CONSTRAINT calendar_days_pkey PRIMARY KEY (date);

--
-- Name: comment_reaction_notices comment_reaction_notices_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.comment_reaction_notices
    ADD CONSTRAINT comment_reaction_notices_pkey PRIMARY KEY (comment_id, actor_id);

--
-- Name: comment_reactions comment_reactions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.comment_reactions
    ADD CONSTRAINT comment_reactions_pkey PRIMARY KEY (id);

--
-- Name: comment_reactions comment_reactions_user_id_comment_id_kind_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.comment_reactions
    ADD CONSTRAINT comment_reactions_user_id_comment_id_kind_key UNIQUE (user_id, comment_id, kind);

--
-- Name: comments comments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.comments
    ADD CONSTRAINT comments_pkey PRIMARY KEY (id);

--
-- Name: cook_diffs cook_diffs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cook_diffs
    ADD CONSTRAINT cook_diffs_pkey PRIMARY KEY (cook_id);

--
-- Name: cook_look_invites cook_look_invites_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cook_look_invites
    ADD CONSTRAINT cook_look_invites_pkey PRIMARY KEY (cook_id, invitee_id);

--
-- Name: cook_sources cook_sources_cook_id_ancestor_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cook_sources
    ADD CONSTRAINT cook_sources_cook_id_ancestor_id_key UNIQUE (cook_id, ancestor_id);

--
-- Name: cook_sources cook_sources_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cook_sources
    ADD CONSTRAINT cook_sources_pkey PRIMARY KEY (id);

--
-- Name: cooks cooks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cooks
    ADD CONSTRAINT cooks_pkey PRIMARY KEY (id);

--
-- Name: dict_calendar dict_calendar_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dict_calendar
    ADD CONSTRAINT dict_calendar_pkey PRIMARY KEY (id);

--
-- Name: dict_equipment_types dict_equipment_types_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dict_equipment_types
    ADD CONSTRAINT dict_equipment_types_pkey PRIMARY KEY (id);

--
-- Name: dict_ingredient_guides dict_ingredient_guides_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dict_ingredient_guides
    ADD CONSTRAINT dict_ingredient_guides_pkey PRIMARY KEY (name);

--
-- Name: dict_ingredients dict_ingredients_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dict_ingredients
    ADD CONSTRAINT dict_ingredients_pkey PRIMARY KEY (id);

--
-- Name: dict_techniques dict_techniques_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dict_techniques
    ADD CONSTRAINT dict_techniques_pkey PRIMARY KEY (id);

--
-- Name: dict_version dict_version_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dict_version
    ADD CONSTRAINT dict_version_pkey PRIMARY KEY (id);

--
-- Name: dishes dishes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dishes
    ADD CONSTRAINT dishes_pkey PRIMARY KEY (id);

--
-- Name: entitlements entitlements_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.entitlements
    ADD CONSTRAINT entitlements_pkey PRIMARY KEY (user_id);

--
-- Name: error_logs error_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.error_logs
    ADD CONSTRAINT error_logs_pkey PRIMARY KEY (id);

--
-- Name: feedback feedback_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.feedback
    ADD CONSTRAINT feedback_pkey PRIMARY KEY (id);

--
-- Name: friend_code_lookups friend_code_lookups_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.friend_code_lookups
    ADD CONSTRAINT friend_code_lookups_pkey PRIMARY KEY (id);

--
-- Name: friend_codes friend_codes_code_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.friend_codes
    ADD CONSTRAINT friend_codes_code_key UNIQUE (code);

--
-- Name: friend_codes friend_codes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.friend_codes
    ADD CONSTRAINT friend_codes_pkey PRIMARY KEY (user_id);

--
-- Name: friend_preferences friend_preferences_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.friend_preferences
    ADD CONSTRAINT friend_preferences_pkey PRIMARY KEY (user_id, friend_id);

--
-- Name: friend_request_declines friend_request_declines_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.friend_request_declines
    ADD CONSTRAINT friend_request_declines_pkey PRIMARY KEY (requester_id, target_id);

--
-- Name: friend_request_waiting friend_request_waiting_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.friend_request_waiting
    ADD CONSTRAINT friend_request_waiting_pkey PRIMARY KEY (requester_id, target_id);

--
-- Name: friend_suggestion_dismissals friend_suggestion_dismissals_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.friend_suggestion_dismissals
    ADD CONSTRAINT friend_suggestion_dismissals_pkey PRIMARY KEY (user_id, dismissed_user_id);

--
-- Name: friendships friendships_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.friendships
    ADD CONSTRAINT friendships_pkey PRIMARY KEY (id);

--
-- Name: friendships friendships_user_low_id_user_high_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.friendships
    ADD CONSTRAINT friendships_user_low_id_user_high_id_key UNIQUE (user_low_id, user_high_id);

--
-- Name: invite_code_attempts invite_code_attempts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invite_code_attempts
    ADD CONSTRAINT invite_code_attempts_pkey PRIMARY KEY (source_hash);

--
-- Name: invites invites_code_hash_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invites
    ADD CONSTRAINT invites_code_hash_key UNIQUE (code_hash);

--
-- Name: invites invites_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invites
    ADD CONSTRAINT invites_pkey PRIMARY KEY (id);

--
-- Name: invites invites_token_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invites
    ADD CONSTRAINT invites_token_key UNIQUE (token);

--
-- Name: join_request_attempts join_request_attempts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.join_request_attempts
    ADD CONSTRAINT join_request_attempts_pkey PRIMARY KEY (id);

--
-- Name: join_requests join_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.join_requests
    ADD CONSTRAINT join_requests_pkey PRIMARY KEY (id);

--
-- Name: notifications notifications_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_pkey PRIMARY KEY (id);

--
-- Name: perf_daily perf_daily_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.perf_daily
    ADD CONSTRAINT perf_daily_pkey PRIMARY KEY (day, build_id, screen, platform, metric);

--
-- Name: perf_samples perf_samples_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.perf_samples
    ADD CONSTRAINT perf_samples_pkey PRIMARY KEY (id);

--
-- Name: photos photos_order_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.photos
    ADD CONSTRAINT photos_order_unique UNIQUE (owner_type, owner_id, sort_order) DEFERRABLE INITIALLY DEFERRED;

--
-- Name: photos photos_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.photos
    ADD CONSTRAINT photos_pkey PRIMARY KEY (id);

--
-- Name: posts posts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.posts
    ADD CONSTRAINT posts_pkey PRIMARY KEY (id);

--
-- Name: product_events product_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_events
    ADD CONSTRAINT product_events_pkey PRIMARY KEY (id);

--
-- Name: product_metrics_monthly product_metrics_monthly_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_metrics_monthly
    ADD CONSTRAINT product_metrics_monthly_pkey PRIMARY KEY (month, metric, segment);

--
-- Name: push_subscriptions push_subscriptions_endpoint_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.push_subscriptions
    ADD CONSTRAINT push_subscriptions_endpoint_key UNIQUE (endpoint);

--
-- Name: push_subscriptions push_subscriptions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.push_subscriptions
    ADD CONSTRAINT push_subscriptions_pkey PRIMARY KEY (id);

--
-- Name: reaction_notices reaction_notices_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reaction_notices
    ADD CONSTRAINT reaction_notices_pkey PRIMARY KEY (post_id, actor_id);

--
-- Name: reactions reactions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reactions
    ADD CONSTRAINT reactions_pkey PRIMARY KEY (id);

--
-- Name: reactions reactions_user_id_post_id_kind_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reactions
    ADD CONSTRAINT reactions_user_id_post_id_kind_key UNIQUE (user_id, post_id, kind);

--
-- Name: seasonal_cards seasonal_cards_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.seasonal_cards
    ADD CONSTRAINT seasonal_cards_pkey PRIMARY KEY (id);

--
-- Name: seasonal_cards seasonal_cards_year_month_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.seasonal_cards
    ADD CONSTRAINT seasonal_cards_year_month_key UNIQUE (year, month);

--
-- Name: seasonal_links seasonal_links_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.seasonal_links
    ADD CONSTRAINT seasonal_links_pkey PRIMARY KEY (id);

--
-- Name: seasonal_links seasonal_links_year_month_item_name_url_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.seasonal_links
    ADD CONSTRAINT seasonal_links_year_month_item_name_url_key UNIQUE (year, month, item_name, url);

--
-- Name: share_links share_links_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.share_links
    ADD CONSTRAINT share_links_pkey PRIMARY KEY (id);

--
-- Name: share_links share_links_token_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.share_links
    ADD CONSTRAINT share_links_token_key UNIQUE (token);

--
-- Name: unmatched_dish_names unmatched_dish_names_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.unmatched_dish_names
    ADD CONSTRAINT unmatched_dish_names_pkey PRIMARY KEY (name_key);

--
-- Name: user_identities user_identities_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_identities
    ADD CONSTRAINT user_identities_pkey PRIMARY KEY (user_id);

--
-- Name: user_profiles user_profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_profiles
    ADD CONSTRAINT user_profiles_pkey PRIMARY KEY (user_id);

--
-- Name: user_settings user_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_settings
    ADD CONSTRAINT user_settings_pkey PRIMARY KEY (user_id);

--
-- Name: versions versions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.versions
    ADD CONSTRAINT versions_pkey PRIMARY KEY (id);

--
-- Name: wish_collection_items wish_collection_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.wish_collection_items
    ADD CONSTRAINT wish_collection_items_pkey PRIMARY KEY (collection_id, wish_id);

--
-- Name: wish_collections wish_collections_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.wish_collections
    ADD CONSTRAINT wish_collections_pkey PRIMARY KEY (id);

--
-- Name: wishes wishes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.wishes
    ADD CONSTRAINT wishes_pkey PRIMARY KEY (id);

--
-- Name: dish_name_suggestions_dish_id_idx; Type: INDEX; Schema: private; Owner: -
--

CREATE INDEX dish_name_suggestions_dish_id_idx ON private.dish_name_suggestions USING btree (dish_id);

--
-- Name: dish_name_suggestions_issue_dish_id_idx; Type: INDEX; Schema: private; Owner: -
--

CREATE INDEX dish_name_suggestions_issue_dish_id_idx ON private.dish_name_suggestions USING btree (issue_dish_id);

--
-- Name: match_items_source_keys; Type: INDEX; Schema: private; Owner: -
--

CREATE INDEX match_items_source_keys ON private.match_items USING gin (source_keys);

--
-- Name: match_items_title_dish; Type: INDEX; Schema: private; Owner: -
--

CREATE INDEX match_items_title_dish ON private.match_items USING btree (title_dish) WHERE (title_dish IS NOT NULL);

--
-- Name: match_items_title_key; Type: INDEX; Schema: private; Owner: -
--

CREATE INDEX match_items_title_key ON private.match_items USING btree (title_key) WHERE (title_key IS NOT NULL);

--
-- Name: version_dish_objections_dish_id_idx; Type: INDEX; Schema: private; Owner: -
--

CREATE INDEX version_dish_objections_dish_id_idx ON private.version_dish_objections USING btree (dish_id);

--
-- Name: admin_audit_logs_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX admin_audit_logs_created ON public.admin_audit_logs USING btree (created_at DESC, id DESC);

--
-- Name: ai_spend_monthly_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ai_spend_monthly_key ON public.ai_spend_monthly USING btree (month, scope, user_id) NULLS NOT DISTINCT;

--
-- Name: ai_usage_alerts_time; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ai_usage_alerts_time ON public.ai_usage_alerts USING btree (created_at DESC, id DESC);

--
-- Name: ai_usage_records_time; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ai_usage_records_time ON public.ai_usage_records USING btree (created_at);

--
-- Name: ai_usage_records_user_time; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ai_usage_records_user_time ON public.ai_usage_records USING btree (user_id, created_at DESC);

--
-- Name: background_jobs_active_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX background_jobs_active_key ON public.background_jobs USING btree (kind, dedupe_key) WHERE (status = ANY (ARRAY['pending'::text, 'running'::text]));

--
-- Name: background_jobs_due; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX background_jobs_due ON public.background_jobs USING btree (kind, run_after) WHERE (status = 'pending'::text);

--
-- Name: background_jobs_finished; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX background_jobs_finished ON public.background_jobs USING btree (updated_at) WHERE (status = ANY (ARRAY['done'::text, 'dead'::text]));

--
-- Name: blocks_blocked; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX blocks_blocked ON public.blocks USING btree (blocked_user_id);

--
-- Name: comment_reactions_comment; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX comment_reactions_comment ON public.comment_reactions USING btree (comment_id);

--
-- Name: comments_parent; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX comments_parent ON public.comments USING btree (parent_comment_id) WHERE (parent_comment_id IS NOT NULL);

--
-- Name: comments_post; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX comments_post ON public.comments USING btree (post_id, created_at) WHERE (deleted_at IS NULL);

--
-- Name: comments_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX comments_user ON public.comments USING btree (user_id) WHERE (user_id IS NOT NULL);

--
-- Name: cook_look_invites_invitee; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX cook_look_invites_invitee ON public.cook_look_invites USING btree (invitee_id);

--
-- Name: cook_sources_ancestor; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX cook_sources_ancestor ON public.cook_sources USING btree (ancestor_id) WHERE (ancestor_id IS NOT NULL);

--
-- Name: cook_sources_continue_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX cook_sources_continue_unique ON public.cook_sources USING btree (cook_id) WHERE (kind = 'continue'::text);

--
-- Name: cook_sources_source_cook; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX cook_sources_source_cook ON public.cook_sources USING btree (source_cook_id) WHERE (source_cook_id IS NOT NULL);

--
-- Name: cook_sources_uses_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX cook_sources_uses_unique ON public.cook_sources USING btree (cook_id, source_cook_id) WHERE (kind = 'uses'::text);

--
-- Name: cooks_deleted; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX cooks_deleted ON public.cooks USING btree (user_id, deleted_at) WHERE (deleted_at IS NOT NULL);

--
-- Name: cooks_drafts; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX cooks_drafts ON public.cooks USING btree (user_id) WHERE (status = 'draft'::text);

--
-- Name: cooks_user_cooked; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX cooks_user_cooked ON public.cooks USING btree (user_id, cooked_on DESC, published_at DESC, id DESC) WHERE ((status = 'published'::text) AND (deleted_at IS NULL));

--
-- Name: cooks_user_published; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX cooks_user_published ON public.cooks USING btree (user_id, published_at DESC, id DESC) WHERE ((status = 'published'::text) AND (deleted_at IS NULL));

--
-- Name: cooks_version; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX cooks_version ON public.cooks USING btree (version_id) WHERE (version_id IS NOT NULL);

--
-- Name: cooks_version_published; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX cooks_version_published ON public.cooks USING btree (version_id, cooked_on DESC) WHERE ((status = 'published'::text) AND (deleted_at IS NULL));

--
-- Name: cooks_wish; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX cooks_wish ON public.cooks USING btree (wish_id) WHERE (wish_id IS NOT NULL);

--
-- Name: dishes_match_terms; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX dishes_match_terms ON public.dishes USING gin (match_terms);

--
-- Name: dishes_match_trgm; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX dishes_match_trgm ON public.dishes USING gin (private.dish_trgm_text(match_terms) extensions.gin_trgm_ops);

--
-- Name: error_logs_dedup; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX error_logs_dedup ON public.error_logs USING btree (source, kind, location, first_at DESC);

--
-- Name: error_logs_last_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX error_logs_last_at ON public.error_logs USING btree (last_at);

--
-- Name: feedback_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX feedback_status ON public.feedback USING btree (status, created_at DESC, id DESC);

--
-- Name: feedback_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX feedback_user ON public.feedback USING btree (user_id, created_at DESC);

--
-- Name: friend_code_lookups_user_time; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX friend_code_lookups_user_time ON public.friend_code_lookups USING btree (user_id, created_at);

--
-- Name: friendships_high; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX friendships_high ON public.friendships USING btree (user_high_id);

--
-- Name: invites_invited_by; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX invites_invited_by ON public.invites USING btree (invited_by) WHERE counts_toward_quota;

--
-- Name: invites_status_expires; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX invites_status_expires ON public.invites USING btree (status, expires_at);

--
-- Name: join_request_attempts_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX join_request_attempts_created ON public.join_request_attempts USING btree (created_at);

--
-- Name: join_request_attempts_source; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX join_request_attempts_source ON public.join_request_attempts USING btree (source_hash, created_at);

--
-- Name: join_requests_cook; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX join_requests_cook ON public.join_requests USING btree (cook_id);

--
-- Name: join_requests_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX join_requests_created ON public.join_requests USING btree (created_at);

--
-- Name: join_requests_invite; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX join_requests_invite ON public.join_requests USING btree (invite_id);

--
-- Name: join_requests_owner; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX join_requests_owner ON public.join_requests USING btree (owner_user_id, created_at);

--
-- Name: join_requests_pending_name; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX join_requests_pending_name ON public.join_requests USING btree (owner_user_id, btrim(name)) WHERE (status = 'pending'::text);

--
-- Name: notifications_feedback; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX notifications_feedback ON public.notifications USING btree (feedback_id) WHERE (feedback_id IS NOT NULL);

--
-- Name: notifications_merge; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX notifications_merge ON public.notifications USING btree (user_id, post_id, type) WHERE (read_at IS NULL);

--
-- Name: notifications_post; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX notifications_post ON public.notifications USING btree (post_id) WHERE (post_id IS NOT NULL);

--
-- Name: notifications_push_due; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX notifications_push_due ON public.notifications USING btree (push_due_at) WHERE (push_due_at IS NOT NULL);

--
-- Name: notifications_seasonal_card; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX notifications_seasonal_card ON public.notifications USING btree (seasonal_card_id) WHERE (seasonal_card_id IS NOT NULL);

--
-- Name: notifications_unread; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX notifications_unread ON public.notifications USING btree (user_id) WHERE (read_at IS NULL);

--
-- Name: notifications_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX notifications_user ON public.notifications USING btree (user_id, updated_at DESC);

--
-- Name: perf_samples_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX perf_samples_created_at ON public.perf_samples USING btree (created_at);

--
-- Name: photos_one_per_avatar; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX photos_one_per_avatar ON public.photos USING btree (owner_id) WHERE (owner_type = 'avatar'::text);

--
-- Name: photos_owner; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX photos_owner ON public.photos USING btree (owner_type, owner_id);

--
-- Name: posts_author_feed; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX posts_author_feed ON public.posts USING btree (author_id, published_at DESC, id DESC) WHERE ((visibility = 'friends'::text) AND (deleted_at IS NULL));

--
-- Name: posts_dish; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX posts_dish ON public.posts USING btree (dish_id, published_at DESC) WHERE (dish_id IS NOT NULL);

--
-- Name: posts_venue_feed; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX posts_venue_feed ON public.posts USING btree (venue_user_id, published_at DESC, id DESC) WHERE ((visibility = 'friends'::text) AND (deleted_at IS NULL));

--
-- Name: product_events_app_open; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX product_events_app_open ON public.product_events USING btree (at) INCLUDE (analytics_id, installed) WHERE (name = 'app.open'::text);

--
-- Name: product_events_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX product_events_at ON public.product_events USING btree (at);

--
-- Name: push_subscriptions_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX push_subscriptions_user ON public.push_subscriptions USING btree (user_id);

--
-- Name: reactions_post; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX reactions_post ON public.reactions USING btree (post_id);

--
-- Name: seasonal_links_hidden; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX seasonal_links_hidden ON public.seasonal_links USING btree (url) WHERE (hidden_at IS NOT NULL);

--
-- Name: share_links_active; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX share_links_active ON public.share_links USING btree (cook_id) WHERE (revoked_at IS NULL);

--
-- Name: share_links_cook; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX share_links_cook ON public.share_links USING btree (cook_id);

--
-- Name: share_links_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX share_links_user ON public.share_links USING btree (user_id);

--
-- Name: versions_branched_from; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX versions_branched_from ON public.versions USING btree (branched_from_version_id) WHERE (branched_from_version_id IS NOT NULL);

--
-- Name: versions_dish; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX versions_dish ON public.versions USING btree (dish_id) WHERE (dish_id IS NOT NULL);

--
-- Name: versions_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX versions_user ON public.versions USING btree (user_id);

--
-- Name: wish_collection_items_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX wish_collection_items_user ON public.wish_collection_items USING btree (user_id);

--
-- Name: wish_collection_items_wish; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX wish_collection_items_wish ON public.wish_collection_items USING btree (wish_id);

--
-- Name: wish_collections_deleted; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX wish_collections_deleted ON public.wish_collections USING btree (deleted_at) WHERE (deleted_at IS NOT NULL);

--
-- Name: wish_collections_name; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX wish_collections_name ON public.wish_collections USING btree (user_id, btrim(name)) WHERE (deleted_at IS NULL);

--
-- Name: wish_collections_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX wish_collections_user ON public.wish_collections USING btree (user_id, created_at) WHERE (deleted_at IS NULL);

--
-- Name: wishes_ancestor; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX wishes_ancestor ON public.wishes USING btree (ancestor_id) WHERE (ancestor_id IS NOT NULL);

--
-- Name: wishes_cooked_cook; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX wishes_cooked_cook ON public.wishes USING btree (cooked_cook_id) WHERE (cooked_cook_id IS NOT NULL);

--
-- Name: wishes_deleted; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX wishes_deleted ON public.wishes USING btree (user_id, deleted_at) WHERE (deleted_at IS NOT NULL);

--
-- Name: wishes_source_cook; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX wishes_source_cook ON public.wishes USING btree (source_cook_id) WHERE (source_cook_id IS NOT NULL);

--
-- Name: wishes_source_wish; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX wishes_source_wish ON public.wishes USING btree (source_wish_id) WHERE (source_wish_id IS NOT NULL);

--
-- Name: wishes_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX wishes_user ON public.wishes USING btree (user_id, created_at DESC) WHERE (deleted_at IS NULL);

--
-- Name: user_settings check_timezone; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER check_timezone BEFORE INSERT OR UPDATE OF timezone ON public.user_settings FOR EACH ROW EXECUTE FUNCTION private.user_settings_before_write();

--
-- Name: blocks clear_friend_request_waiting; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER clear_friend_request_waiting AFTER INSERT ON public.blocks FOR EACH ROW EXECUTE FUNCTION private.clear_friend_request_waiting();

--
-- Name: friendships clear_friend_request_waiting; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER clear_friend_request_waiting AFTER INSERT OR UPDATE OF status ON public.friendships FOR EACH ROW EXECUTE FUNCTION private.clear_friend_request_waiting();

--
-- Name: comments comments_before_write; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER comments_before_write BEFORE INSERT OR UPDATE ON public.comments FOR EACH ROW EXECUTE FUNCTION private.comments_before_write();

--
-- Name: cooks cooks_before_write; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER cooks_before_write BEFORE INSERT OR UPDATE ON public.cooks FOR EACH ROW EXECUTE FUNCTION private.cooks_before_write();

--
-- Name: cooks cooks_delete_photos; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER cooks_delete_photos AFTER DELETE ON public.cooks FOR EACH ROW EXECUTE FUNCTION private.cooks_delete_photos();

--
-- Name: cooks cooks_notify; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER cooks_notify AFTER UPDATE OF status ON public.cooks FOR EACH ROW WHEN (((old.status IS DISTINCT FROM 'published'::text) AND (new.status = 'published'::text))) EXECUTE FUNCTION private.notify_cook_published();

--
-- Name: cooks cooks_revoke_share_link; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER cooks_revoke_share_link AFTER UPDATE OF status, visibility, deleted_at, purged_at ON public.cooks FOR EACH ROW WHEN (((new.status <> 'published'::text) OR (new.visibility <> 'friends'::text) OR (new.deleted_at IS NOT NULL) OR (new.purged_at IS NOT NULL))) EXECUTE FUNCTION private.revoke_share_link();

--
-- Name: user_profiles delete_welcome_post; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER delete_welcome_post AFTER DELETE ON public.user_profiles FOR EACH ROW EXECUTE FUNCTION private.delete_welcome_post_with_user();

--
-- Name: background_jobs log_dead_job; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER log_dead_job AFTER UPDATE OF status ON public.background_jobs FOR EACH ROW WHEN (((new.status = 'dead'::text) AND (old.status IS DISTINCT FROM 'dead'::text))) EXECUTE FUNCTION private.log_dead_background_job();

--
-- Name: admin_audit_logs no_truncate; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER no_truncate BEFORE TRUNCATE ON public.admin_audit_logs FOR EACH STATEMENT EXECUTE FUNCTION private.admin_audit_logs_immutable();

--
-- Name: admin_audit_logs no_update_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER no_update_delete BEFORE DELETE OR UPDATE ON public.admin_audit_logs FOR EACH ROW EXECUTE FUNCTION private.admin_audit_logs_immutable();

--
-- Name: notifications notifications_push; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER notifications_push AFTER INSERT ON public.notifications FOR EACH ROW EXECUTE FUNCTION private.dispatch_push();

--
-- Name: notifications notifications_rules; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER notifications_rules BEFORE INSERT ON public.notifications FOR EACH ROW EXECUTE FUNCTION private.notifications_before_insert();

--
-- Name: photos photos_before_write; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER photos_before_write BEFORE INSERT OR UPDATE ON public.photos FOR EACH ROW EXECUTE FUNCTION private.photos_before_write();

--
-- Name: comments reject_seasonal_interaction; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER reject_seasonal_interaction BEFORE INSERT ON public.comments FOR EACH ROW EXECUTE FUNCTION private.reject_seasonal_interaction();

--
-- Name: reactions reject_seasonal_interaction; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER reject_seasonal_interaction BEFORE INSERT ON public.reactions FOR EACH ROW EXECUTE FUNCTION private.reject_seasonal_interaction();

--
-- Name: ancestors set_timestamps; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_timestamps BEFORE UPDATE ON public.ancestors FOR EACH ROW EXECUTE FUNCTION private.set_timestamps();

--
-- Name: background_jobs set_timestamps; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_timestamps BEFORE UPDATE ON public.background_jobs FOR EACH ROW EXECUTE FUNCTION private.set_timestamps();

--
-- Name: comments set_timestamps; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_timestamps BEFORE UPDATE ON public.comments FOR EACH ROW EXECUTE FUNCTION private.set_timestamps();

--
-- Name: cooks set_timestamps; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_timestamps BEFORE UPDATE ON public.cooks FOR EACH ROW EXECUTE FUNCTION private.set_timestamps();

--
-- Name: friend_codes set_timestamps; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_timestamps BEFORE UPDATE ON public.friend_codes FOR EACH ROW EXECUTE FUNCTION private.set_timestamps();

--
-- Name: friend_preferences set_timestamps; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_timestamps BEFORE UPDATE ON public.friend_preferences FOR EACH ROW EXECUTE FUNCTION private.set_timestamps();

--
-- Name: join_requests set_timestamps; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_timestamps BEFORE UPDATE ON public.join_requests FOR EACH ROW EXECUTE FUNCTION private.set_timestamps();

--
-- Name: posts set_timestamps; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_timestamps BEFORE UPDATE ON public.posts FOR EACH ROW EXECUTE FUNCTION private.set_timestamps();

--
-- Name: seasonal_cards set_timestamps; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_timestamps BEFORE UPDATE ON public.seasonal_cards FOR EACH ROW EXECUTE FUNCTION private.set_timestamps();

--
-- Name: seasonal_links set_timestamps; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_timestamps BEFORE UPDATE ON public.seasonal_links FOR EACH ROW EXECUTE FUNCTION private.set_timestamps();

--
-- Name: share_links set_timestamps; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_timestamps BEFORE UPDATE ON public.share_links FOR EACH ROW EXECUTE FUNCTION private.set_timestamps();

--
-- Name: user_identities set_timestamps; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_timestamps BEFORE UPDATE ON public.user_identities FOR EACH ROW EXECUTE FUNCTION private.set_timestamps();

--
-- Name: user_profiles set_timestamps; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_timestamps BEFORE UPDATE ON public.user_profiles FOR EACH ROW EXECUTE FUNCTION private.set_timestamps();

--
-- Name: user_settings set_timestamps; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_timestamps BEFORE UPDATE ON public.user_settings FOR EACH ROW EXECUTE FUNCTION private.set_timestamps();

--
-- Name: versions set_timestamps; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_timestamps BEFORE UPDATE ON public.versions FOR EACH ROW EXECUTE FUNCTION private.set_timestamps();

--
-- Name: wish_collections set_timestamps; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_timestamps BEFORE UPDATE ON public.wish_collections FOR EACH ROW EXECUTE FUNCTION private.set_timestamps();

--
-- Name: wishes set_timestamps; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_timestamps BEFORE UPDATE ON public.wishes FOR EACH ROW EXECUTE FUNCTION private.set_timestamps();

--
-- Name: app_config set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.app_config FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

--
-- Name: entitlements set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.entitlements FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

--
-- Name: invite_code_attempts set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.invite_code_attempts FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

--
-- Name: invites set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.invites FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

--
-- Name: cooks sync_cook_match_insert; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER sync_cook_match_insert AFTER INSERT ON public.cooks FOR EACH ROW WHEN ((new.status = 'published'::text)) EXECUTE FUNCTION private.sync_cook_match();

--
-- Name: cooks sync_cook_match_update; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER sync_cook_match_update AFTER UPDATE ON public.cooks FOR EACH ROW WHEN (((new.status = 'published'::text) AND (((((old.status IS DISTINCT FROM new.status) OR (old.version_id IS DISTINCT FROM new.version_id)) OR (old.title IS DISTINCT FROM new.title)) OR (old.wish_id IS DISTINCT FROM new.wish_id)) OR (old.user_id IS DISTINCT FROM new.user_id)))) EXECUTE FUNCTION private.sync_cook_match();

--
-- Name: cooks sync_cook_post; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER sync_cook_post AFTER INSERT OR UPDATE OF status, visibility, deleted_at, purged_at, user_id, version_id, published_at ON public.cooks FOR EACH ROW EXECUTE FUNCTION private.sync_cook_post();

--
-- Name: cooks sync_cook_post_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER sync_cook_post_delete AFTER DELETE ON public.cooks FOR EACH ROW EXECUTE FUNCTION private.sync_cook_post();

--
-- Name: cook_sources sync_cook_source_match; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER sync_cook_source_match AFTER INSERT OR DELETE OR UPDATE ON public.cook_sources FOR EACH ROW EXECUTE FUNCTION private.sync_cook_source_match();

--
-- Name: cooks sync_first_share; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER sync_first_share AFTER UPDATE OF status, visibility ON public.cooks FOR EACH ROW WHEN (((new.status = 'published'::text) AND (new.visibility = 'friends'::text) AND (new.user_id IS NOT NULL) AND (new.deleted_at IS NULL) AND (new.purged_at IS NULL) AND ((old.status IS DISTINCT FROM new.status) OR (old.visibility IS DISTINCT FROM new.visibility)))) EXECUTE FUNCTION private.notify_first_share();

--
-- Name: versions sync_version_posts; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER sync_version_posts AFTER UPDATE OF venue_user_id, dish_id ON public.versions FOR EACH ROW EXECUTE FUNCTION private.sync_version_posts();

--
-- Name: versions sync_version_wishes; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER sync_version_wishes AFTER UPDATE OF dish_id ON public.versions FOR EACH ROW WHEN (((new.dish_id IS NOT NULL) AND (new.dish_id IS DISTINCT FROM old.dish_id))) EXECUTE FUNCTION private.sync_version_wishes();

--
-- Name: wishes sync_wish_match_insert; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER sync_wish_match_insert AFTER INSERT ON public.wishes FOR EACH ROW EXECUTE FUNCTION private.sync_wish_match();

--
-- Name: wishes sync_wish_match_update; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER sync_wish_match_update AFTER UPDATE ON public.wishes FOR EACH ROW WHEN (((((((old.title IS DISTINCT FROM new.title) OR (old.user_id IS DISTINCT FROM new.user_id)) OR (old.ancestor_id IS DISTINCT FROM new.ancestor_id)) OR (old.source_cook_id IS DISTINCT FROM new.source_cook_id)) OR (old.source_wish_id IS DISTINCT FROM new.source_wish_id)) OR (old.cooked_cook_id IS DISTINCT FROM new.cooked_cook_id))) EXECUTE FUNCTION private.sync_wish_match();

--
-- Name: wishes sync_wish_post; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER sync_wish_post AFTER INSERT OR UPDATE OF shared_to_feed, deleted_at, dish_id, user_id ON public.wishes FOR EACH ROW EXECUTE FUNCTION private.sync_wish_post();

--
-- Name: wishes sync_wish_post_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER sync_wish_post_delete AFTER DELETE ON public.wishes FOR EACH ROW EXECUTE FUNCTION private.sync_wish_post();

--
-- Name: user_identities user_identities_check_bio; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER user_identities_check_bio BEFORE INSERT OR UPDATE OF bio ON public.user_identities FOR EACH ROW EXECUTE FUNCTION private.user_identities_check_bio();

--
-- Name: versions versions_before_write; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER versions_before_write BEFORE INSERT OR UPDATE ON public.versions FOR EACH ROW EXECUTE FUNCTION private.versions_before_write();

--
-- Name: wish_collection_items wish_collection_items_before_insert; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER wish_collection_items_before_insert BEFORE INSERT ON public.wish_collection_items FOR EACH ROW EXECUTE FUNCTION private.wish_collection_items_before_insert();

--
-- Name: wish_collections wish_collections_before_write; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER wish_collections_before_write BEFORE INSERT OR UPDATE ON public.wish_collections FOR EACH ROW EXECUTE FUNCTION private.wish_collections_before_write();

--
-- Name: wishes wishes_before_write; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER wishes_before_write BEFORE INSERT OR UPDATE ON public.wishes FOR EACH ROW EXECUTE FUNCTION private.wishes_before_write();

--
-- Name: wishes wishes_notify; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER wishes_notify AFTER INSERT OR UPDATE OF shared_to_feed ON public.wishes FOR EACH ROW EXECUTE FUNCTION private.notify_wish_shared();

--
-- Name: dish_name_suggestions dish_name_suggestions_dish_id_fkey; Type: FK CONSTRAINT; Schema: private; Owner: -
--

ALTER TABLE ONLY private.dish_name_suggestions
    ADD CONSTRAINT dish_name_suggestions_dish_id_fkey FOREIGN KEY (dish_id) REFERENCES public.dishes(id);

--
-- Name: dish_name_suggestions dish_name_suggestions_issue_dish_id_fkey; Type: FK CONSTRAINT; Schema: private; Owner: -
--

ALTER TABLE ONLY private.dish_name_suggestions
    ADD CONSTRAINT dish_name_suggestions_issue_dish_id_fkey FOREIGN KEY (issue_dish_id) REFERENCES public.dishes(id);

--
-- Name: dish_name_suggestions dish_name_suggestions_name_key_fkey; Type: FK CONSTRAINT; Schema: private; Owner: -
--

ALTER TABLE ONLY private.dish_name_suggestions
    ADD CONSTRAINT dish_name_suggestions_name_key_fkey FOREIGN KEY (name_key) REFERENCES public.unmatched_dish_names(name_key) ON DELETE CASCADE;

--
-- Name: first_share_notified first_share_notified_user_id_fkey; Type: FK CONSTRAINT; Schema: private; Owner: -
--

ALTER TABLE ONLY private.first_share_notified
    ADD CONSTRAINT first_share_notified_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

--
-- Name: match_items match_items_cook_id_fkey; Type: FK CONSTRAINT; Schema: private; Owner: -
--

ALTER TABLE ONLY private.match_items
    ADD CONSTRAINT match_items_cook_id_fkey FOREIGN KEY (cook_id) REFERENCES public.cooks(id) ON DELETE CASCADE;

--
-- Name: match_items match_items_wish_id_fkey; Type: FK CONSTRAINT; Schema: private; Owner: -
--

ALTER TABLE ONLY private.match_items
    ADD CONSTRAINT match_items_wish_id_fkey FOREIGN KEY (wish_id) REFERENCES public.wishes(id) ON DELETE CASCADE;

--
-- Name: version_dish_objections version_dish_objections_dish_id_fkey; Type: FK CONSTRAINT; Schema: private; Owner: -
--

ALTER TABLE ONLY private.version_dish_objections
    ADD CONSTRAINT version_dish_objections_dish_id_fkey FOREIGN KEY (dish_id) REFERENCES public.dishes(id);

--
-- Name: version_dish_objections version_dish_objections_version_id_fkey; Type: FK CONSTRAINT; Schema: private; Owner: -
--

ALTER TABLE ONLY private.version_dish_objections
    ADD CONSTRAINT version_dish_objections_version_id_fkey FOREIGN KEY (version_id) REFERENCES public.versions(id) ON DELETE CASCADE;

--
-- Name: version_suggested_names version_suggested_names_version_id_fkey; Type: FK CONSTRAINT; Schema: private; Owner: -
--

ALTER TABLE ONLY private.version_suggested_names
    ADD CONSTRAINT version_suggested_names_version_id_fkey FOREIGN KEY (version_id) REFERENCES public.versions(id) ON DELETE CASCADE;

--
-- Name: ai_rate_counters ai_rate_counters_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ai_rate_counters
    ADD CONSTRAINT ai_rate_counters_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

--
-- Name: ai_spend_monthly ai_spend_monthly_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ai_spend_monthly
    ADD CONSTRAINT ai_spend_monthly_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

--
-- Name: ai_usage_alerts ai_usage_alerts_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ai_usage_alerts
    ADD CONSTRAINT ai_usage_alerts_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

--
-- Name: ai_usage_records ai_usage_records_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ai_usage_records
    ADD CONSTRAINT ai_usage_records_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

--
-- Name: analytics_identities analytics_identities_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.analytics_identities
    ADD CONSTRAINT analytics_identities_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

--
-- Name: background_jobs background_jobs_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.background_jobs
    ADD CONSTRAINT background_jobs_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES auth.users(id) ON DELETE SET NULL;

--
-- Name: blocks blocks_blocked_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.blocks
    ADD CONSTRAINT blocks_blocked_user_id_fkey FOREIGN KEY (blocked_user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

--
-- Name: blocks blocks_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.blocks
    ADD CONSTRAINT blocks_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

--
-- Name: comment_reaction_notices comment_reaction_notices_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.comment_reaction_notices
    ADD CONSTRAINT comment_reaction_notices_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES auth.users(id) ON DELETE CASCADE;

--
-- Name: comment_reaction_notices comment_reaction_notices_comment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.comment_reaction_notices
    ADD CONSTRAINT comment_reaction_notices_comment_id_fkey FOREIGN KEY (comment_id) REFERENCES public.comments(id) ON DELETE CASCADE;

--
-- Name: comment_reactions comment_reactions_comment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.comment_reactions
    ADD CONSTRAINT comment_reactions_comment_id_fkey FOREIGN KEY (comment_id) REFERENCES public.comments(id) ON DELETE CASCADE;

--
-- Name: comment_reactions comment_reactions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.comment_reactions
    ADD CONSTRAINT comment_reactions_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

--
-- Name: comments comments_parent_comment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.comments
    ADD CONSTRAINT comments_parent_comment_id_fkey FOREIGN KEY (parent_comment_id) REFERENCES public.comments(id) ON DELETE SET NULL;

--
-- Name: comments comments_post_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.comments
    ADD CONSTRAINT comments_post_id_fkey FOREIGN KEY (post_id) REFERENCES public.posts(id) ON DELETE CASCADE;

--
-- Name: comments comments_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.comments
    ADD CONSTRAINT comments_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE SET NULL;

--
-- Name: cook_diffs cook_diffs_cook_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cook_diffs
    ADD CONSTRAINT cook_diffs_cook_id_fkey FOREIGN KEY (cook_id) REFERENCES public.cooks(id) ON DELETE CASCADE;

--
-- Name: cook_look_invites cook_look_invites_cook_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cook_look_invites
    ADD CONSTRAINT cook_look_invites_cook_id_fkey FOREIGN KEY (cook_id) REFERENCES public.cooks(id) ON DELETE CASCADE;

--
-- Name: cook_look_invites cook_look_invites_invitee_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cook_look_invites
    ADD CONSTRAINT cook_look_invites_invitee_id_fkey FOREIGN KEY (invitee_id) REFERENCES auth.users(id) ON DELETE CASCADE;

--
-- Name: cook_sources cook_sources_ancestor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cook_sources
    ADD CONSTRAINT cook_sources_ancestor_id_fkey FOREIGN KEY (ancestor_id) REFERENCES public.ancestors(id) ON DELETE RESTRICT;

--
-- Name: cook_sources cook_sources_cook_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cook_sources
    ADD CONSTRAINT cook_sources_cook_id_fkey FOREIGN KEY (cook_id) REFERENCES public.cooks(id) ON DELETE CASCADE;

--
-- Name: cook_sources cook_sources_source_cook_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cook_sources
    ADD CONSTRAINT cook_sources_source_cook_id_fkey FOREIGN KEY (source_cook_id) REFERENCES public.cooks(id) ON DELETE SET NULL;

--
-- Name: cooks cooks_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cooks
    ADD CONSTRAINT cooks_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE SET NULL;

--
-- Name: cooks cooks_version_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cooks
    ADD CONSTRAINT cooks_version_id_fkey FOREIGN KEY (version_id) REFERENCES public.versions(id) ON DELETE RESTRICT;

--
-- Name: cooks cooks_wish_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cooks
    ADD CONSTRAINT cooks_wish_id_fkey FOREIGN KEY (wish_id) REFERENCES public.wishes(id) ON DELETE SET NULL;

--
-- Name: dict_equipment_types dict_equipment_types_replaced_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dict_equipment_types
    ADD CONSTRAINT dict_equipment_types_replaced_by_fkey FOREIGN KEY (replaced_by) REFERENCES public.dict_equipment_types(id) DEFERRABLE INITIALLY DEFERRED;

--
-- Name: dict_ingredients dict_ingredients_replaced_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dict_ingredients
    ADD CONSTRAINT dict_ingredients_replaced_by_fkey FOREIGN KEY (replaced_by) REFERENCES public.dict_ingredients(id) DEFERRABLE INITIALLY DEFERRED;

--
-- Name: dict_techniques dict_techniques_replaced_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dict_techniques
    ADD CONSTRAINT dict_techniques_replaced_by_fkey FOREIGN KEY (replaced_by) REFERENCES public.dict_techniques(id) DEFERRABLE INITIALLY DEFERRED;

--
-- Name: dishes dishes_emerged_from_version_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dishes
    ADD CONSTRAINT dishes_emerged_from_version_id_fkey FOREIGN KEY (emerged_from_version_id) REFERENCES public.versions(id) ON DELETE SET NULL;

--
-- Name: dishes dishes_replaced_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dishes
    ADD CONSTRAINT dishes_replaced_by_fkey FOREIGN KEY (replaced_by) REFERENCES public.dishes(id) DEFERRABLE INITIALLY DEFERRED;

--
-- Name: entitlements entitlements_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.entitlements
    ADD CONSTRAINT entitlements_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

--
-- Name: feedback feedback_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.feedback
    ADD CONSTRAINT feedback_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

--
-- Name: friend_code_lookups friend_code_lookups_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.friend_code_lookups
    ADD CONSTRAINT friend_code_lookups_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

--
-- Name: friend_codes friend_codes_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.friend_codes
    ADD CONSTRAINT friend_codes_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

--
-- Name: friend_preferences friend_preferences_friend_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.friend_preferences
    ADD CONSTRAINT friend_preferences_friend_id_fkey FOREIGN KEY (friend_id) REFERENCES auth.users(id) ON DELETE CASCADE;

--
-- Name: friend_preferences friend_preferences_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.friend_preferences
    ADD CONSTRAINT friend_preferences_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

--
-- Name: friend_request_declines friend_request_declines_requester_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.friend_request_declines
    ADD CONSTRAINT friend_request_declines_requester_id_fkey FOREIGN KEY (requester_id) REFERENCES auth.users(id) ON DELETE CASCADE;

--
-- Name: friend_request_declines friend_request_declines_target_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.friend_request_declines
    ADD CONSTRAINT friend_request_declines_target_id_fkey FOREIGN KEY (target_id) REFERENCES auth.users(id) ON DELETE CASCADE;

--
-- Name: friend_request_waiting friend_request_waiting_requester_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.friend_request_waiting
    ADD CONSTRAINT friend_request_waiting_requester_id_fkey FOREIGN KEY (requester_id) REFERENCES auth.users(id) ON DELETE CASCADE;

--
-- Name: friend_request_waiting friend_request_waiting_target_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.friend_request_waiting
    ADD CONSTRAINT friend_request_waiting_target_id_fkey FOREIGN KEY (target_id) REFERENCES auth.users(id) ON DELETE CASCADE;

--
-- Name: friend_suggestion_dismissals friend_suggestion_dismissals_dismissed_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.friend_suggestion_dismissals
    ADD CONSTRAINT friend_suggestion_dismissals_dismissed_user_id_fkey FOREIGN KEY (dismissed_user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

--
-- Name: friend_suggestion_dismissals friend_suggestion_dismissals_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.friend_suggestion_dismissals
    ADD CONSTRAINT friend_suggestion_dismissals_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

--
-- Name: friendships friendships_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.friendships
    ADD CONSTRAINT friendships_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES auth.users(id) ON DELETE CASCADE;

--
-- Name: friendships friendships_user_high_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.friendships
    ADD CONSTRAINT friendships_user_high_id_fkey FOREIGN KEY (user_high_id) REFERENCES auth.users(id) ON DELETE CASCADE;

--
-- Name: friendships friendships_user_low_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.friendships
    ADD CONSTRAINT friendships_user_low_id_fkey FOREIGN KEY (user_low_id) REFERENCES auth.users(id) ON DELETE CASCADE;

--
-- Name: invites invites_accepted_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invites
    ADD CONSTRAINT invites_accepted_user_id_fkey FOREIGN KEY (accepted_user_id) REFERENCES auth.users(id) ON DELETE SET NULL;

--
-- Name: invites invites_invited_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invites
    ADD CONSTRAINT invites_invited_by_fkey FOREIGN KEY (invited_by) REFERENCES auth.users(id) ON DELETE SET NULL;

--
-- Name: join_requests join_requests_cook_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.join_requests
    ADD CONSTRAINT join_requests_cook_id_fkey FOREIGN KEY (cook_id) REFERENCES public.cooks(id) ON DELETE SET NULL;

--
-- Name: join_requests join_requests_invite_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.join_requests
    ADD CONSTRAINT join_requests_invite_id_fkey FOREIGN KEY (invite_id) REFERENCES public.invites(id) ON DELETE SET NULL;

--
-- Name: join_requests join_requests_owner_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.join_requests
    ADD CONSTRAINT join_requests_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

--
-- Name: notifications notifications_feedback_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_feedback_id_fkey FOREIGN KEY (feedback_id) REFERENCES public.feedback(id) ON DELETE CASCADE;

--
-- Name: notifications notifications_post_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_post_id_fkey FOREIGN KEY (post_id) REFERENCES public.posts(id) ON DELETE CASCADE;

--
-- Name: notifications notifications_seasonal_card_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_seasonal_card_id_fkey FOREIGN KEY (seasonal_card_id) REFERENCES public.seasonal_cards(id) ON DELETE CASCADE;

--
-- Name: notifications notifications_target_cook_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_target_cook_id_fkey FOREIGN KEY (target_cook_id) REFERENCES public.cooks(id) ON DELETE CASCADE;

--
-- Name: notifications notifications_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

--
-- Name: photos photos_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.photos
    ADD CONSTRAINT photos_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

--
-- Name: posts posts_author_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.posts
    ADD CONSTRAINT posts_author_id_fkey FOREIGN KEY (author_id) REFERENCES auth.users(id) ON DELETE SET NULL;

--
-- Name: posts posts_dish_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.posts
    ADD CONSTRAINT posts_dish_id_fkey FOREIGN KEY (dish_id) REFERENCES public.dishes(id) ON DELETE SET NULL;

--
-- Name: posts posts_venue_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.posts
    ADD CONSTRAINT posts_venue_user_id_fkey FOREIGN KEY (venue_user_id) REFERENCES auth.users(id) ON DELETE SET NULL;

--
-- Name: push_subscriptions push_subscriptions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.push_subscriptions
    ADD CONSTRAINT push_subscriptions_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

--
-- Name: reaction_notices reaction_notices_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reaction_notices
    ADD CONSTRAINT reaction_notices_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES auth.users(id) ON DELETE CASCADE;

--
-- Name: reaction_notices reaction_notices_post_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reaction_notices
    ADD CONSTRAINT reaction_notices_post_id_fkey FOREIGN KEY (post_id) REFERENCES public.posts(id) ON DELETE CASCADE;

--
-- Name: reactions reactions_post_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reactions
    ADD CONSTRAINT reactions_post_id_fkey FOREIGN KEY (post_id) REFERENCES public.posts(id) ON DELETE CASCADE;

--
-- Name: reactions reactions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reactions
    ADD CONSTRAINT reactions_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

--
-- Name: share_links share_links_cook_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.share_links
    ADD CONSTRAINT share_links_cook_id_fkey FOREIGN KEY (cook_id) REFERENCES public.cooks(id) ON DELETE CASCADE;

--
-- Name: share_links share_links_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.share_links
    ADD CONSTRAINT share_links_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

--
-- Name: user_identities user_identities_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_identities
    ADD CONSTRAINT user_identities_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

--
-- Name: user_profiles user_profiles_invite_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_profiles
    ADD CONSTRAINT user_profiles_invite_id_fkey FOREIGN KEY (invite_id) REFERENCES public.invites(id) ON DELETE SET NULL;

--
-- Name: user_profiles user_profiles_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_profiles
    ADD CONSTRAINT user_profiles_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

--
-- Name: user_settings user_settings_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_settings
    ADD CONSTRAINT user_settings_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

--
-- Name: versions versions_branched_from_version_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.versions
    ADD CONSTRAINT versions_branched_from_version_id_fkey FOREIGN KEY (branched_from_version_id) REFERENCES public.versions(id) ON DELETE SET NULL;

--
-- Name: versions versions_continued_from_cook_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.versions
    ADD CONSTRAINT versions_continued_from_cook_fkey FOREIGN KEY (continued_from_cook_id) REFERENCES public.cooks(id) ON DELETE SET NULL;

--
-- Name: versions versions_dish_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.versions
    ADD CONSTRAINT versions_dish_id_fkey FOREIGN KEY (dish_id) REFERENCES public.dishes(id) ON DELETE RESTRICT;

--
-- Name: versions versions_starred_cook_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.versions
    ADD CONSTRAINT versions_starred_cook_fkey FOREIGN KEY (starred_cook_id) REFERENCES public.cooks(id) ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED;

--
-- Name: versions versions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.versions
    ADD CONSTRAINT versions_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE SET NULL;

--
-- Name: versions versions_venue_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.versions
    ADD CONSTRAINT versions_venue_user_id_fkey FOREIGN KEY (venue_user_id) REFERENCES auth.users(id) ON DELETE SET NULL;

--
-- Name: wish_collection_items wish_collection_items_collection_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.wish_collection_items
    ADD CONSTRAINT wish_collection_items_collection_id_fkey FOREIGN KEY (collection_id) REFERENCES public.wish_collections(id) ON DELETE CASCADE;

--
-- Name: wish_collection_items wish_collection_items_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.wish_collection_items
    ADD CONSTRAINT wish_collection_items_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

--
-- Name: wish_collection_items wish_collection_items_wish_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.wish_collection_items
    ADD CONSTRAINT wish_collection_items_wish_id_fkey FOREIGN KEY (wish_id) REFERENCES public.wishes(id) ON DELETE CASCADE;

--
-- Name: wish_collections wish_collections_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.wish_collections
    ADD CONSTRAINT wish_collections_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

--
-- Name: wishes wishes_ancestor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.wishes
    ADD CONSTRAINT wishes_ancestor_id_fkey FOREIGN KEY (ancestor_id) REFERENCES public.ancestors(id) ON DELETE RESTRICT;

--
-- Name: wishes wishes_cooked_cook_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.wishes
    ADD CONSTRAINT wishes_cooked_cook_id_fkey FOREIGN KEY (cooked_cook_id) REFERENCES public.cooks(id) ON DELETE SET NULL;

--
-- Name: wishes wishes_dish_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.wishes
    ADD CONSTRAINT wishes_dish_id_fkey FOREIGN KEY (dish_id) REFERENCES public.dishes(id) ON DELETE SET NULL;

--
-- Name: wishes wishes_source_cook_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.wishes
    ADD CONSTRAINT wishes_source_cook_id_fkey FOREIGN KEY (source_cook_id) REFERENCES public.cooks(id) ON DELETE RESTRICT;

--
-- Name: wishes wishes_source_wish_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.wishes
    ADD CONSTRAINT wishes_source_wish_id_fkey FOREIGN KEY (source_wish_id) REFERENCES public.wishes(id) ON DELETE SET NULL;

--
-- Name: wishes wishes_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.wishes
    ADD CONSTRAINT wishes_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

--
-- Name: dish_name_suggestions; Type: ROW SECURITY; Schema: private; Owner: -
--

ALTER TABLE private.dish_name_suggestions ENABLE ROW LEVEL SECURITY;

--
-- Name: first_share_notified; Type: ROW SECURITY; Schema: private; Owner: -
--

ALTER TABLE private.first_share_notified ENABLE ROW LEVEL SECURITY;

--
-- Name: match_items; Type: ROW SECURITY; Schema: private; Owner: -
--

ALTER TABLE private.match_items ENABLE ROW LEVEL SECURITY;

--
-- Name: version_dish_objections; Type: ROW SECURITY; Schema: private; Owner: -
--

ALTER TABLE private.version_dish_objections ENABLE ROW LEVEL SECURITY;

--
-- Name: admin_audit_logs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.admin_audit_logs ENABLE ROW LEVEL SECURITY;

--
-- Name: ai_rate_counters; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.ai_rate_counters ENABLE ROW LEVEL SECURITY;

--
-- Name: ai_spend_monthly; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.ai_spend_monthly ENABLE ROW LEVEL SECURITY;

--
-- Name: ai_usage_alerts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.ai_usage_alerts ENABLE ROW LEVEL SECURITY;

--
-- Name: ai_usage_records; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.ai_usage_records ENABLE ROW LEVEL SECURITY;

--
-- Name: analytics_identities; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.analytics_identities ENABLE ROW LEVEL SECURITY;

--
-- Name: ancestors; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.ancestors ENABLE ROW LEVEL SECURITY;

--
-- Name: app_config; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.app_config ENABLE ROW LEVEL SECURITY;

--
-- Name: background_jobs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.background_jobs ENABLE ROW LEVEL SECURITY;

--
-- Name: blocks; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.blocks ENABLE ROW LEVEL SECURITY;

--
-- Name: calendar_days; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.calendar_days ENABLE ROW LEVEL SECURITY;

--
-- Name: comment_reaction_notices; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.comment_reaction_notices ENABLE ROW LEVEL SECURITY;

--
-- Name: comment_reactions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.comment_reactions ENABLE ROW LEVEL SECURITY;

--
-- Name: comments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.comments ENABLE ROW LEVEL SECURITY;

--
-- Name: cook_diffs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.cook_diffs ENABLE ROW LEVEL SECURITY;

--
-- Name: cook_look_invites; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.cook_look_invites ENABLE ROW LEVEL SECURITY;

--
-- Name: cook_sources; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.cook_sources ENABLE ROW LEVEL SECURITY;

--
-- Name: cooks; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.cooks ENABLE ROW LEVEL SECURITY;

--
-- Name: dict_calendar; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.dict_calendar ENABLE ROW LEVEL SECURITY;

--
-- Name: dict_equipment_types; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.dict_equipment_types ENABLE ROW LEVEL SECURITY;

--
-- Name: dict_ingredient_guides; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.dict_ingredient_guides ENABLE ROW LEVEL SECURITY;

--
-- Name: dict_ingredients; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.dict_ingredients ENABLE ROW LEVEL SECURITY;

--
-- Name: dict_techniques; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.dict_techniques ENABLE ROW LEVEL SECURITY;

--
-- Name: dict_version; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.dict_version ENABLE ROW LEVEL SECURITY;

--
-- Name: dishes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.dishes ENABLE ROW LEVEL SECURITY;

--
-- Name: entitlements; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.entitlements ENABLE ROW LEVEL SECURITY;

--
-- Name: error_logs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.error_logs ENABLE ROW LEVEL SECURITY;

--
-- Name: feedback; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.feedback ENABLE ROW LEVEL SECURITY;

--
-- Name: friend_code_lookups; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.friend_code_lookups ENABLE ROW LEVEL SECURITY;

--
-- Name: friend_codes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.friend_codes ENABLE ROW LEVEL SECURITY;

--
-- Name: friend_preferences; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.friend_preferences ENABLE ROW LEVEL SECURITY;

--
-- Name: friend_request_declines; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.friend_request_declines ENABLE ROW LEVEL SECURITY;

--
-- Name: friend_request_waiting; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.friend_request_waiting ENABLE ROW LEVEL SECURITY;

--
-- Name: friend_suggestion_dismissals; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.friend_suggestion_dismissals ENABLE ROW LEVEL SECURITY;

--
-- Name: friendships; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.friendships ENABLE ROW LEVEL SECURITY;

--
-- Name: invite_code_attempts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.invite_code_attempts ENABLE ROW LEVEL SECURITY;

--
-- Name: invites; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.invites ENABLE ROW LEVEL SECURITY;

--
-- Name: join_request_attempts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.join_request_attempts ENABLE ROW LEVEL SECURITY;

--
-- Name: join_requests; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.join_requests ENABLE ROW LEVEL SECURITY;

--
-- Name: notifications; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

--
-- Name: perf_daily; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.perf_daily ENABLE ROW LEVEL SECURITY;

--
-- Name: perf_samples; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.perf_samples ENABLE ROW LEVEL SECURITY;

--
-- Name: photos; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.photos ENABLE ROW LEVEL SECURITY;

--
-- Name: posts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.posts ENABLE ROW LEVEL SECURITY;

--
-- Name: product_events; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.product_events ENABLE ROW LEVEL SECURITY;

--
-- Name: product_metrics_monthly; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.product_metrics_monthly ENABLE ROW LEVEL SECURITY;

--
-- Name: push_subscriptions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;

--
-- Name: push_subscriptions push_subscriptions_delete_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY push_subscriptions_delete_own ON public.push_subscriptions FOR DELETE TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));

--
-- Name: push_subscriptions push_subscriptions_select_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY push_subscriptions_select_own ON public.push_subscriptions FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));

--
-- Name: reaction_notices; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.reaction_notices ENABLE ROW LEVEL SECURITY;

--
-- Name: reactions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.reactions ENABLE ROW LEVEL SECURITY;

--
-- Name: seasonal_cards; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.seasonal_cards ENABLE ROW LEVEL SECURITY;

--
-- Name: seasonal_links; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.seasonal_links ENABLE ROW LEVEL SECURITY;

--
-- Name: share_links; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.share_links ENABLE ROW LEVEL SECURITY;

--
-- Name: unmatched_dish_names; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.unmatched_dish_names ENABLE ROW LEVEL SECURITY;

--
-- Name: user_identities; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.user_identities ENABLE ROW LEVEL SECURITY;

--
-- Name: user_profiles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.user_profiles ENABLE ROW LEVEL SECURITY;

--
-- Name: user_settings; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.user_settings ENABLE ROW LEVEL SECURITY;

--
-- Name: versions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.versions ENABLE ROW LEVEL SECURITY;

--
-- Name: wish_collection_items; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.wish_collection_items ENABLE ROW LEVEL SECURITY;

--
-- Name: wish_collections; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.wish_collections ENABLE ROW LEVEL SECURITY;

--
-- Name: wishes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.wishes ENABLE ROW LEVEL SECURITY;

--
-- Name: share_links 作者讀自己的公開連結; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "作者讀自己的公開連結" ON public.share_links FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));

--
-- Name: cook_look_invites 作者讀自己紀錄的邀請; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "作者讀自己紀錄的邀請" ON public.cook_look_invites FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.cooks c
  WHERE ((c.id = cook_look_invites.cook_id) AND (c.user_id = ( SELECT auth.uid() AS uid))))));

--
-- Name: blocks 封鎖的人讀封鎖清單; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "封鎖的人讀封鎖清單" ON public.blocks FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));

--
-- Name: dict_calendar 已登入的人可以讀; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "已登入的人可以讀" ON public.dict_calendar FOR SELECT TO authenticated USING (true);

--
-- Name: dict_equipment_types 已登入的人可以讀; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "已登入的人可以讀" ON public.dict_equipment_types FOR SELECT TO authenticated USING (true);

--
-- Name: dict_ingredient_guides 已登入的人可以讀; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "已登入的人可以讀" ON public.dict_ingredient_guides FOR SELECT TO authenticated USING (true);

--
-- Name: dict_ingredients 已登入的人可以讀; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "已登入的人可以讀" ON public.dict_ingredients FOR SELECT TO authenticated USING (true);

--
-- Name: dict_techniques 已登入的人可以讀; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "已登入的人可以讀" ON public.dict_techniques FOR SELECT TO authenticated USING (true);

--
-- Name: dict_version 已登入的人可以讀; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "已登入的人可以讀" ON public.dict_version FOR SELECT TO authenticated USING (true);

--
-- Name: dishes 已登入的人可以讀; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "已登入的人可以讀" ON public.dishes FOR SELECT TO authenticated USING (true);

--
-- Name: seasonal_cards 已登入的人讀已發佈的時節卡; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "已登入的人讀已發佈的時節卡" ON public.seasonal_cards FOR SELECT TO authenticated USING ((status = 'published'::text));

--
-- Name: notifications 本人刪自己的通知; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "本人刪自己的通知" ON public.notifications FOR DELETE TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));

--
-- Name: wishes 本人改想做的話; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "本人改想做的話" ON public.wishes FOR UPDATE TO authenticated USING (((user_id = ( SELECT auth.uid() AS uid)) AND (deleted_at IS NULL))) WITH CHECK (((user_id = ( SELECT auth.uid() AS uid)) AND private.is_active_user()));

--
-- Name: user_identities 本人改自己的暱稱; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "本人改自己的暱稱" ON public.user_identities FOR UPDATE TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid))) WITH CHECK (((user_id = ( SELECT auth.uid() AS uid)) AND private.is_active_user()));

--
-- Name: user_settings 本人改自己的設定; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "本人改自己的設定" ON public.user_settings FOR UPDATE TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid))) WITH CHECK (((user_id = ( SELECT auth.uid() AS uid)) AND private.is_active_user()));

--
-- Name: notifications 本人標成已讀; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "本人標成已讀" ON public.notifications FOR UPDATE TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid))) WITH CHECK ((user_id = ( SELECT auth.uid() AS uid)));

--
-- Name: wish_collection_items 本人讀自己清單裡的想做; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "本人讀自己清單裡的想做" ON public.wish_collection_items FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));

--
-- Name: friend_codes 本人讀自己的好友代號; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "本人讀自己的好友代號" ON public.friend_codes FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));

--
-- Name: friend_preferences 本人讀自己的好友設定; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "本人讀自己的好友設定" ON public.friend_preferences FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));

--
-- Name: wishes 本人讀自己的想做; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "本人讀自己的想做" ON public.wishes FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));

--
-- Name: entitlements 本人讀自己的方案; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "本人讀自己的方案" ON public.entitlements FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));

--
-- Name: wish_collections 本人讀自己的清單; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "本人讀自己的清單" ON public.wish_collections FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));

--
-- Name: user_settings 本人讀自己的設定; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "本人讀自己的設定" ON public.user_settings FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));

--
-- Name: notifications 本人讀自己的通知; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "本人讀自己的通知" ON public.notifications FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));

--
-- Name: friendships 當事人讀好友關係; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "當事人讀好友關係" ON public.friendships FOR SELECT TO authenticated USING (((( SELECT auth.uid() AS uid) = user_low_id) OR (( SELECT auth.uid() AS uid) = user_high_id)));

--
-- Name: reactions 看得到動態的人讀反應; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "看得到動態的人讀反應" ON public.reactions FOR SELECT TO authenticated USING ((private.can_view_post(( SELECT auth.uid() AS uid), post_id) AND (NOT private.is_blocked(( SELECT auth.uid() AS uid), user_id))));

--
-- Name: comments 看得到動態的人讀留言; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "看得到動態的人讀留言" ON public.comments FOR SELECT TO authenticated USING (((deleted_at IS NULL) AND private.can_view_post(( SELECT auth.uid() AS uid), post_id) AND (NOT private.is_blocked(( SELECT auth.uid() AS uid), user_id))));

--
-- Name: comment_reactions 看得到留言的人讀愛心; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "看得到留言的人讀愛心" ON public.comment_reactions FOR SELECT TO authenticated USING (((NOT private.is_blocked(( SELECT auth.uid() AS uid), user_id)) AND (EXISTS ( SELECT 1
   FROM public.comments c
  WHERE (c.id = comment_reactions.comment_id)))));

--
-- Name: user_identities 看得到的人可以讀暱稱; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "看得到的人可以讀暱稱" ON public.user_identities FOR SELECT TO authenticated USING (private.can_see_identity(user_id));

--
-- Name: posts 看得到的人讀動態; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "看得到的人讀動態" ON public.posts FOR SELECT TO authenticated USING (private.can_view_post(( SELECT auth.uid() AS uid), id));

--
-- Name: versions 看得到的人讀版本; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "看得到的人讀版本" ON public.versions FOR SELECT TO authenticated USING (private.can_view_version(( SELECT auth.uid() AS uid), id));

--
-- Name: ancestors 看得到的人讀祖先; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "看得到的人讀祖先" ON public.ancestors FOR SELECT TO authenticated USING (private.can_view_ancestor(id));

--
-- Name: cooks 看得到的人讀紀錄; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "看得到的人讀紀錄" ON public.cooks FOR SELECT TO authenticated USING (private.can_view_cook(( SELECT auth.uid() AS uid), id));

--
-- Name: cook_sources 看得到紀錄的人讀來源; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "看得到紀錄的人讀來源" ON public.cook_sources FOR SELECT TO authenticated USING (private.can_view_cook(( SELECT auth.uid() AS uid), cook_id));

--
-- Name: cook_diffs 看得到紀錄的人讀差異; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "看得到紀錄的人讀差異" ON public.cook_diffs FOR SELECT TO authenticated USING (private.can_view_cook(( SELECT auth.uid() AS uid), cook_id));

--
-- Name: photos 看得到紀錄的人讀照片; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "看得到紀錄的人讀照片" ON public.photos FOR SELECT TO authenticated USING (((owner_type = 'cook'::text) AND private.can_view_cook(( SELECT auth.uid() AS uid), owner_id)));

--
-- Name: photos 看得到身分的人可以讀頭像; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "看得到身分的人可以讀頭像" ON public.photos FOR SELECT TO authenticated USING ((private.can_see_identity(user_id) OR private.is_my_invitee(user_id)));

--
-- Name: cook_look_invites 被請的人讀送出的邀請; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "被請的人讀送出的邀請" ON public.cook_look_invites FOR SELECT TO authenticated USING (((invitee_id = ( SELECT auth.uid() AS uid)) AND (notified_at IS NOT NULL)));

--
-- Name: SCHEMA private; Type: ACL; Schema: -; Owner: -
--

GRANT USAGE ON SCHEMA private TO authenticated;
GRANT USAGE ON SCHEMA private TO service_role;

--
-- Name: SCHEMA public; Type: ACL; Schema: -; Owner: -
--

GRANT USAGE ON SCHEMA public TO postgres;
GRANT USAGE ON SCHEMA public TO anon;
GRANT USAGE ON SCHEMA public TO authenticated;
GRANT USAGE ON SCHEMA public TO service_role;

--
-- Name: FUNCTION ai_budget_state(p_now timestamp with time zone); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.ai_budget_state(p_now timestamp with time zone) FROM PUBLIC;

--
-- Name: FUNCTION ai_raise_alert(p_user uuid, p_kind text, p_dedupe text, p_detail jsonb, p_now timestamp with time zone); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.ai_raise_alert(p_user uuid, p_kind text, p_dedupe text, p_detail jsonb, p_now timestamp with time zone) FROM PUBLIC;

--
-- Name: FUNCTION apply_cook_photos(p_user uuid, p_cook_id uuid, p_photos jsonb); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.apply_cook_photos(p_user uuid, p_cook_id uuid, p_photos jsonb) FROM PUBLIC;

--
-- Name: FUNCTION apply_cook_sources(p_cook_id uuid, p_sources jsonb); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.apply_cook_sources(p_cook_id uuid, p_sources jsonb) FROM PUBLIC;

--
-- Name: FUNCTION assert_admin(p_admin uuid); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.assert_admin(p_admin uuid) FROM PUBLIC;

--
-- Name: FUNCTION assert_invite_capacity(p_except_invite uuid); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.assert_invite_capacity(p_except_invite uuid) FROM PUBLIC;

--
-- Name: FUNCTION assert_json_matches(p_name text, p_schema json, p_value jsonb); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.assert_json_matches(p_name text, p_schema json, p_value jsonb) FROM PUBLIC;

--
-- Name: FUNCTION audit_admin(p_admin uuid, p_action text, p_target_type text, p_target_id text, p_detail jsonb); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.audit_admin(p_admin uuid, p_action text, p_target_type text, p_target_id text, p_detail jsonb) FROM PUBLIC;

--
-- Name: FUNCTION avatar_map(p_user_ids uuid[]); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.avatar_map(p_user_ids uuid[]) FROM PUBLIC;

--
-- Name: FUNCTION befriend_from_invite(p_inviter uuid, p_user uuid); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.befriend_from_invite(p_inviter uuid, p_user uuid) FROM PUBLIC;

--
-- Name: FUNCTION body_excerpt(p_body text); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.body_excerpt(p_body text) FROM PUBLIC;

--
-- Name: FUNCTION calendar_holidays(p_from date, p_to date); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.calendar_holidays(p_from date, p_to date) FROM PUBLIC;

--
-- Name: FUNCTION calendar_long_weekends(p_from date, p_to date); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.calendar_long_weekends(p_from date, p_to date) FROM PUBLIC;

--
-- Name: FUNCTION calendar_missing(p_now timestamp with time zone); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.calendar_missing(p_now timestamp with time zone) FROM PUBLIC;

--
-- Name: FUNCTION calendar_valid(p jsonb); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.calendar_valid(p jsonb) FROM PUBLIC;

--
-- Name: FUNCTION call_push(p_body jsonb); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.call_push(p_body jsonb) FROM PUBLIC;

--
-- Name: FUNCTION can_access_photo_path(p_name text, p_write boolean); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.can_access_photo_path(p_name text, p_write boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION private.can_access_photo_path(p_name text, p_write boolean) TO authenticated;

--
-- Name: FUNCTION can_open_person(p_viewer uuid, p_user uuid); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.can_open_person(p_viewer uuid, p_user uuid) FROM PUBLIC;

--
-- Name: FUNCTION can_see_identity(p_user_id uuid); Type: ACL; Schema: private; Owner: -
--

GRANT ALL ON FUNCTION private.can_see_identity(p_user_id uuid) TO authenticated;
GRANT ALL ON FUNCTION private.can_see_identity(p_user_id uuid) TO service_role;

--
-- Name: FUNCTION can_upload_feedback(p_name text); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.can_upload_feedback(p_name text) FROM PUBLIC;
GRANT ALL ON FUNCTION private.can_upload_feedback(p_name text) TO authenticated;

--
-- Name: FUNCTION can_upload_share_preview(p_name text); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.can_upload_share_preview(p_name text) FROM PUBLIC;
GRANT ALL ON FUNCTION private.can_upload_share_preview(p_name text) TO authenticated;

--
-- Name: FUNCTION can_view_ancestor(p_ancestor_id uuid); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.can_view_ancestor(p_ancestor_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION private.can_view_ancestor(p_ancestor_id uuid) TO authenticated;

--
-- Name: FUNCTION can_view_comment(p_user uuid, p_comment_id uuid); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.can_view_comment(p_user uuid, p_comment_id uuid) FROM PUBLIC;

--
-- Name: FUNCTION can_view_cook(p_viewer uuid, p_cook_id uuid); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.can_view_cook(p_viewer uuid, p_cook_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION private.can_view_cook(p_viewer uuid, p_cook_id uuid) TO authenticated;

--
-- Name: FUNCTION is_uuid_v7(id uuid); Type: ACL; Schema: private; Owner: -
--

GRANT ALL ON FUNCTION private.is_uuid_v7(id uuid) TO authenticated;
GRANT ALL ON FUNCTION private.is_uuid_v7(id uuid) TO service_role;

--
-- Name: FUNCTION uuid_v7(); Type: ACL; Schema: private; Owner: -
--

GRANT ALL ON FUNCTION private.uuid_v7() TO service_role;

--
-- Name: TABLE notifications; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,DELETE ON TABLE public.notifications TO authenticated;

--
-- Name: COLUMN notifications.read_at; Type: ACL; Schema: public; Owner: -
--

GRANT UPDATE(read_at) ON TABLE public.notifications TO authenticated;

--
-- Name: FUNCTION can_view_notification(p_user uuid, n public.notifications); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.can_view_notification(p_user uuid, n public.notifications) FROM PUBLIC;

--
-- Name: FUNCTION can_view_post(p_viewer uuid, p_post_id uuid); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.can_view_post(p_viewer uuid, p_post_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION private.can_view_post(p_viewer uuid, p_post_id uuid) TO authenticated;

--
-- Name: FUNCTION can_view_version(p_viewer uuid, p_version_id uuid); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.can_view_version(p_viewer uuid, p_version_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION private.can_view_version(p_viewer uuid, p_version_id uuid) TO authenticated;

--
-- Name: FUNCTION card_item_thumb(p_cook uuid, p_ancestors uuid[], OUT path text, OUT url text); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.card_item_thumb(p_cook uuid, p_ancestors uuid[], OUT path text, OUT url text) FROM PUBLIC;

--
-- Name: FUNCTION check_cook_uses(p_cook_id uuid); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.check_cook_uses(p_cook_id uuid) FROM PUBLIC;

--
-- Name: FUNCTION clean_dish_title(p_title text); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.clean_dish_title(p_title text) FROM PUBLIC;

--
-- Name: FUNCTION clean_subtitle(p_value text); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.clean_subtitle(p_value text) FROM PUBLIC;

--
-- Name: FUNCTION clean_wish_collection_name(p_name text); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.clean_wish_collection_name(p_name text) FROM PUBLIC;

--
-- Name: FUNCTION clear_friend_request_waiting(); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.clear_friend_request_waiting() FROM PUBLIC;

--
-- Name: FUNCTION comments_before_write(); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.comments_before_write() FROM PUBLIC;

--
-- Name: FUNCTION consume_friend_code_lookup(p_user uuid); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.consume_friend_code_lookup(p_user uuid) FROM PUBLIC;

--
-- Name: FUNCTION continued_moment(p_user uuid, p_source_cook_id uuid); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.continued_moment(p_user uuid, p_source_cook_id uuid) FROM PUBLIC;

--
-- Name: FUNCTION cook_friend_cooked(p_viewer uuid, p_cook_ids uuid[]); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.cook_friend_cooked(p_viewer uuid, p_cook_ids uuid[]) FROM PUBLIC;

--
-- Name: FUNCTION cook_friend_entries(p_viewer uuid, p_cook_ids uuid[]); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.cook_friend_entries(p_viewer uuid, p_cook_ids uuid[]) FROM PUBLIC;

--
-- Name: FUNCTION cook_is_referenced(p_cook_id uuid); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.cook_is_referenced(p_cook_id uuid) FROM PUBLIC;

--
-- Name: FUNCTION cook_my_cooked(p_viewer uuid, p_cook_ids uuid[]); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.cook_my_cooked(p_viewer uuid, p_cook_ids uuid[]) FROM PUBLIC;

--
-- Name: FUNCTION cook_my_entries(p_viewer uuid, p_cook_ids uuid[]); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.cook_my_entries(p_viewer uuid, p_cook_ids uuid[]) FROM PUBLIC;

--
-- Name: FUNCTION cook_my_wish(p_viewer uuid, p_cook_ids uuid[]); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.cook_my_wish(p_viewer uuid, p_cook_ids uuid[]) FROM PUBLIC;

--
-- Name: FUNCTION cook_photos_pending(p_cook_id uuid); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.cook_photos_pending(p_cook_id uuid) FROM PUBLIC;

--
-- Name: FUNCTION cook_text_hash(p_title text, p_body text); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.cook_text_hash(p_title text, p_body text) FROM PUBLIC;

--
-- Name: FUNCTION create_welcome_post(p_new_user uuid, p_inviter uuid); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.create_welcome_post(p_new_user uuid, p_inviter uuid) FROM PUBLIC;

--
-- Name: FUNCTION data_invariants(); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.data_invariants() FROM PUBLIC;

--
-- Name: FUNCTION delete_welcome_post_with_user(); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.delete_welcome_post_with_user() FROM PUBLIC;

--
-- Name: FUNCTION dish_candidates(p_title text, p_first text, p_limit integer); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.dish_candidates(p_title text, p_first text, p_limit integer) FROM PUBLIC;

--
-- Name: FUNCTION dish_trgm_text(p_terms text[]); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.dish_trgm_text(p_terms text[]) FROM PUBLIC;

--
-- Name: FUNCTION dishes_of(p_owner uuid, p_viewer uuid); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.dishes_of(p_owner uuid, p_viewer uuid) FROM PUBLIC;

--
-- Name: FUNCTION dispatch_background_jobs(); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.dispatch_background_jobs() FROM PUBLIC;

--
-- Name: FUNCTION dispatch_due_pushes(); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.dispatch_due_pushes() FROM PUBLIC;

--
-- Name: FUNCTION dispatch_push(); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.dispatch_push() FROM PUBLIC;

--
-- Name: FUNCTION drop_version_if_empty(p_version_id uuid); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.drop_version_if_empty(p_version_id uuid) FROM PUBLIC;

--
-- Name: FUNCTION enqueue_dish_review(p_now timestamp with time zone); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.enqueue_dish_review(p_now timestamp with time zone) FROM PUBLIC;

--
-- Name: FUNCTION enqueue_organize_cook(p_cook_id uuid, p_delay interval); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.enqueue_organize_cook(p_cook_id uuid, p_delay interval) FROM PUBLIC;

--
-- Name: FUNCTION enqueue_seasonal_calendar(); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.enqueue_seasonal_calendar() FROM PUBLIC;

--
-- Name: FUNCTION enqueue_seasonal_draft(p_now timestamp with time zone); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.enqueue_seasonal_draft(p_now timestamp with time zone) FROM PUBLIC;

--
-- Name: FUNCTION enqueue_seasonal_links(p_now timestamp with time zone); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.enqueue_seasonal_links(p_now timestamp with time zone) FROM PUBLIC;

--
-- Name: FUNCTION feed_candidates(p_user uuid, p_before_published_at timestamp with time zone, p_before_id uuid); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.feed_candidates(p_user uuid, p_before_published_at timestamp with time zone, p_before_id uuid) FROM PUBLIC;

--
-- Name: FUNCTION feed_recap_data(p_user uuid, p_seen timestamp with time zone); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.feed_recap_data(p_user uuid, p_seen timestamp with time zone) FROM PUBLIC;

--
-- Name: FUNCTION friend_dish_pairs(p_viewer uuid, p_friends uuid[]); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.friend_dish_pairs(p_viewer uuid, p_friends uuid[]) FROM PUBLIC;

--
-- Name: FUNCTION friend_ids(p_user uuid); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.friend_ids(p_user uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION private.friend_ids(p_user uuid) TO authenticated;

--
-- Name: FUNCTION friend_suggestion_rows(p_user uuid, p_limit integer); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.friend_suggestion_rows(p_user uuid, p_limit integer) FROM PUBLIC;

--
-- Name: FUNCTION has_few_friends(p_user uuid); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.has_few_friends(p_user uuid) FROM PUBLIC;

--
-- Name: FUNCTION hash_invite_token(p_token text); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.hash_invite_token(p_token text) FROM PUBLIC;

--
-- Name: FUNCTION health_problems(); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.health_problems() FROM PUBLIC;

--
-- Name: FUNCTION identity_level(p_viewer uuid, p_user uuid); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.identity_level(p_viewer uuid, p_user uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION private.identity_level(p_viewer uuid, p_user uuid) TO authenticated;

--
-- Name: FUNCTION import_calendar(p_calendar jsonb); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.import_calendar(p_calendar jsonb) FROM PUBLIC;

--
-- Name: FUNCTION import_dictionaries(p_data jsonb); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.import_dictionaries(p_data jsonb) FROM PUBLIC;

--
-- Name: FUNCTION import_dictionaries_core(p_data jsonb); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.import_dictionaries_core(p_data jsonb) FROM PUBLIC;

--
-- Name: FUNCTION import_ingredient_guides(p_guides jsonb); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.import_ingredient_guides(p_guides jsonb) FROM PUBLIC;

--
-- Name: FUNCTION ingredient_guide_valid(p jsonb); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.ingredient_guide_valid(p jsonb) FROM PUBLIC;

--
-- Name: FUNCTION init_first_admin(p_email text, p_display_name text); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.init_first_admin(p_email text, p_display_name text) FROM PUBLIC;

--
-- Name: FUNCTION invite_card_next(p_user uuid, p_state jsonb); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.invite_card_next(p_user uuid, p_state jsonb) FROM PUBLIC;

--
-- Name: FUNCTION invite_quota_used(p_user uuid); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.invite_quota_used(p_user uuid) FROM PUBLIC;

--
-- Name: FUNCTION is_active_user(); Type: ACL; Schema: private; Owner: -
--

GRANT ALL ON FUNCTION private.is_active_user() TO authenticated;
GRANT ALL ON FUNCTION private.is_active_user() TO service_role;

--
-- Name: FUNCTION is_blocked(p_a uuid, p_b uuid); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.is_blocked(p_a uuid, p_b uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION private.is_blocked(p_a uuid, p_b uuid) TO authenticated;

--
-- Name: FUNCTION is_friend(p_a uuid, p_b uuid); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.is_friend(p_a uuid, p_b uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION private.is_friend(p_a uuid, p_b uuid) TO authenticated;

--
-- Name: FUNCTION is_friend_of_friend(p_a uuid, p_b uuid); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.is_friend_of_friend(p_a uuid, p_b uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION private.is_friend_of_friend(p_a uuid, p_b uuid) TO authenticated;

--
-- Name: FUNCTION is_my_invitee(p_user_id uuid); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.is_my_invitee(p_user_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION private.is_my_invitee(p_user_id uuid) TO authenticated;

--
-- Name: FUNCTION keep_waiting(p_requester uuid, p_target uuid, p_expires_at timestamp with time zone); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.keep_waiting(p_requester uuid, p_target uuid, p_expires_at timestamp with time zone) FROM PUBLIC;

--
-- Name: FUNCTION last_friend_activity(p_user uuid); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.last_friend_activity(p_user uuid) FROM PUBLIC;

--
-- Name: FUNCTION live_dish_suggestions(); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.live_dish_suggestions() FROM PUBLIC;

--
-- Name: FUNCTION log_dead_background_job(); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.log_dead_background_job() FROM PUBLIC;

--
-- Name: FUNCTION log_error(p_source text, p_kind text, p_location text, p_severity text, p_app_version text, p_platform text); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.log_error(p_source text, p_kind text, p_location text, p_severity text, p_app_version text, p_platform text) FROM PUBLIC;

--
-- Name: FUNCTION match_children(p_ids uuid[]); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.match_children(p_ids uuid[]) FROM PUBLIC;

--
-- Name: FUNCTION match_dish(p_title text); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.match_dish(p_title text) FROM PUBLIC;

--
-- Name: FUNCTION match_dish_ending(p_text text); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.match_dish_ending(p_text text) FROM PUBLIC;

--
-- Name: FUNCTION match_dish_suffix(p_title text); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.match_dish_suffix(p_title text) FROM PUBLIC;

--
-- Name: FUNCTION match_has_source(p_keys uuid[], p_user uuid); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.match_has_source(p_keys uuid[], p_user uuid) FROM PUBLIC;

--
-- Name: FUNCTION match_pairs(p_items private.match_items[], p_users uuid[]); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.match_pairs(p_items private.match_items[], p_users uuid[]) FROM PUBLIC;

--
-- Name: FUNCTION match_parents(p_ids uuid[]); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.match_parents(p_ids uuid[]) FROM PUBLIC;

--
-- Name: FUNCTION match_source_keys(p_ids uuid[]); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.match_source_keys(p_ids uuid[]) FROM PUBLIC;

--
-- Name: FUNCTION match_title_dish(p_title text); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.match_title_dish(p_title text) FROM PUBLIC;

--
-- Name: FUNCTION match_title_key(p_title text); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.match_title_key(p_title text) FROM PUBLIC;

--
-- Name: FUNCTION moment_cover(p_cook_id uuid); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.moment_cover(p_cook_id uuid) FROM PUBLIC;

--
-- Name: FUNCTION moment_name(p_viewer uuid, p_user uuid); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.moment_name(p_viewer uuid, p_user uuid) FROM PUBLIC;

--
-- Name: FUNCTION mutual_friends(p_viewer uuid, p_others uuid[]); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.mutual_friends(p_viewer uuid, p_others uuid[]) FROM PUBLIC;

--
-- Name: FUNCTION new_friend_code(); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.new_friend_code() FROM PUBLIC;

--
-- Name: FUNCTION new_invite_token(); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.new_invite_token() FROM PUBLIC;

--
-- Name: FUNCTION notification_reaction_kinds(p_viewer uuid, p_post_id uuid, p_actor_ids uuid[]); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.notification_reaction_kinds(p_viewer uuid, p_post_id uuid, p_actor_ids uuid[]) FROM PUBLIC;

--
-- Name: FUNCTION notifications_before_insert(); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.notifications_before_insert() FROM PUBLIC;

--
-- Name: FUNCTION notify_cook_published(); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.notify_cook_published() FROM PUBLIC;

--
-- Name: FUNCTION notify_enabled(p_user uuid, p_type text); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.notify_enabled(p_user uuid, p_type text) FROM PUBLIC;

--
-- Name: FUNCTION notify_first_share(); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.notify_first_share() FROM PUBLIC;

--
-- Name: FUNCTION notify_merge(p_user uuid, p_type text, p_post_id uuid, p_actor uuid); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.notify_merge(p_user uuid, p_type text, p_post_id uuid, p_actor uuid) FROM PUBLIC;

--
-- Name: FUNCTION notify_wish_shared(); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.notify_wish_shared() FROM PUBLIC;

--
-- Name: FUNCTION pending_dish_names(); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.pending_dish_names() FROM PUBLIC;

--
-- Name: FUNCTION perf_rating(p_metric text, p_value double precision); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.perf_rating(p_metric text, p_value double precision) FROM PUBLIC;

--
-- Name: FUNCTION photo_edit_schema(); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.photo_edit_schema() FROM PUBLIC;
GRANT ALL ON FUNCTION private.photo_edit_schema() TO service_role;

--
-- Name: FUNCTION prompt_card_next(p_user uuid, p_state jsonb, p_invite jsonb, p_kind text, p_asked boolean); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.prompt_card_next(p_user uuid, p_state jsonb, p_invite jsonb, p_kind text, p_asked boolean) FROM PUBLIC;

--
-- Name: FUNCTION public_share_cook(p_token text); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.public_share_cook(p_token text) FROM PUBLIC;

--
-- Name: FUNCTION publish_seasonal_card(p_now timestamp with time zone); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.publish_seasonal_card(p_now timestamp with time zone) FROM PUBLIC;

--
-- Name: FUNCTION purge_background_jobs(); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.purge_background_jobs() FROM PUBLIC;

--
-- Name: FUNCTION purge_deleted_cooks(); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.purge_deleted_cooks() FROM PUBLIC;

--
-- Name: FUNCTION purge_deleted_wish_collections(); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.purge_deleted_wish_collections() FROM PUBLIC;

--
-- Name: FUNCTION purge_deleted_wishes(); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.purge_deleted_wishes() FROM PUBLIC;

--
-- Name: FUNCTION purge_old_ai_usage(); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.purge_old_ai_usage() FROM PUBLIC;

--
-- Name: FUNCTION purge_old_cron_runs(); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.purge_old_cron_runs() FROM PUBLIC;

--
-- Name: FUNCTION purge_old_error_logs(); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.purge_old_error_logs() FROM PUBLIC;

--
-- Name: FUNCTION purge_old_join_requests(); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.purge_old_join_requests() FROM PUBLIC;

--
-- Name: FUNCTION purge_old_notifications(); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.purge_old_notifications() FROM PUBLIC;

--
-- Name: FUNCTION purge_old_perf_samples(); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.purge_old_perf_samples() FROM PUBLIC;

--
-- Name: FUNCTION purge_old_product_events(); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.purge_old_product_events() FROM PUBLIC;

--
-- Name: FUNCTION purge_stale_drafts(); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.purge_stale_drafts() FROM PUBLIC;

--
-- Name: FUNCTION purge_unclaimed_accounts(); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.purge_unclaimed_accounts() FROM PUBLIC;

--
-- Name: FUNCTION refresh_match_items(p_ids uuid[]); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.refresh_match_items(p_ids uuid[]) FROM PUBLIC;

--
-- Name: FUNCTION refresh_unmatched_dish_names(); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.refresh_unmatched_dish_names() FROM PUBLIC;

--
-- Name: FUNCTION reject_seasonal_interaction(); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.reject_seasonal_interaction() FROM PUBLIC;

--
-- Name: FUNCTION rematch_dishes(); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.rematch_dishes() FROM PUBLIC;

--
-- Name: FUNCTION request_friend(p_requester uuid, p_target uuid, p_via text); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.request_friend(p_requester uuid, p_target uuid, p_via text) FROM PUBLIC;

--
-- Name: FUNCTION requeue_unmatched_cooks(p_before timestamp with time zone); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.requeue_unmatched_cooks(p_before timestamp with time zone) FROM PUBLIC;

--
-- Name: FUNCTION require_active_user(); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.require_active_user() FROM PUBLIC;

--
-- Name: FUNCTION resolve_cook_version(p_user uuid, p_version jsonb); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.resolve_cook_version(p_user uuid, p_version jsonb) FROM PUBLIC;

--
-- Name: FUNCTION resolve_friend_code(p_viewer uuid, p_code text); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.resolve_friend_code(p_viewer uuid, p_code text) FROM PUBLIC;

--
-- Name: FUNCTION reviewable_dish_names(); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.reviewable_dish_names() FROM PUBLIC;

--
-- Name: FUNCTION revoke_share_link(); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.revoke_share_link() FROM PUBLIC;

--
-- Name: FUNCTION rollup_event_segments(p_month text); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.rollup_event_segments(p_month text) FROM PUBLIC;

--
-- Name: FUNCTION rollup_last_month_product_metrics(); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.rollup_last_month_product_metrics() FROM PUBLIC;

--
-- Name: FUNCTION rollup_perf_daily(); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.rollup_perf_daily() FROM PUBLIC;

--
-- Name: FUNCTION rollup_product_metrics(p_month text); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.rollup_product_metrics(p_month text) FROM PUBLIC;

--
-- Name: FUNCTION rollup_recent_product_metrics(); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.rollup_recent_product_metrics() FROM PUBLIC;

--
-- Name: FUNCTION run_daily_maintenance(); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.run_daily_maintenance() FROM PUBLIC;

--
-- Name: FUNCTION run_health_check(); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.run_health_check() FROM PUBLIC;

--
-- Name: FUNCTION scheduled_runs(); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.scheduled_runs() FROM PUBLIC;

--
-- Name: FUNCTION seasonal_greeting(p_month integer); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.seasonal_greeting(p_month integer) FROM PUBLIC;

--
-- Name: FUNCTION seasonal_link_source(p_url text); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.seasonal_link_source(p_url text) FROM PUBLIC;

--
-- Name: FUNCTION seasonal_template(p_year integer, p_month integer, OUT title text, OUT body text); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.seasonal_template(p_year integer, p_month integer, OUT title text, OUT body text) FROM PUBLIC;

--
-- Name: FUNCTION second_time_moment(p_cook_id uuid); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.second_time_moment(p_cook_id uuid) FROM PUBLIC;

--
-- Name: FUNCTION send_look_invites(p_cook_id uuid); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.send_look_invites(p_cook_id uuid) FROM PUBLIC;

--
-- Name: FUNCTION send_push_request(p_notification_id uuid); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.send_push_request(p_notification_id uuid) FROM PUBLIC;

--
-- Name: FUNCTION shared_cook_titles(); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.shared_cook_titles() FROM PUBLIC;

--
-- Name: FUNCTION suggestion_card_active(p_state jsonb); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.suggestion_card_active(p_state jsonb) FROM PUBLIC;

--
-- Name: FUNCTION suggestion_card_people(p_user uuid); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.suggestion_card_people(p_user uuid) FROM PUBLIC;

--
-- Name: FUNCTION sync_cook_match(); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.sync_cook_match() FROM PUBLIC;

--
-- Name: FUNCTION sync_cook_post(); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.sync_cook_post() FROM PUBLIC;

--
-- Name: FUNCTION sync_cook_source_match(); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.sync_cook_source_match() FROM PUBLIC;

--
-- Name: FUNCTION sync_version_posts(); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.sync_version_posts() FROM PUBLIC;

--
-- Name: FUNCTION sync_version_wishes(); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.sync_version_wishes() FROM PUBLIC;

--
-- Name: FUNCTION sync_wish_match(); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.sync_wish_match() FROM PUBLIC;

--
-- Name: FUNCTION sync_wish_post(); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.sync_wish_post() FROM PUBLIC;

--
-- Name: FUNCTION visible_notifications(p_user uuid); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.visible_notifications(p_user uuid) FROM PUBLIC;

--
-- Name: FUNCTION welcome_relation(p_viewer uuid, p_new_user uuid); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.welcome_relation(p_viewer uuid, p_new_user uuid) FROM PUBLIC;

--
-- Name: FUNCTION wish_collection_items_before_insert(); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.wish_collection_items_before_insert() FROM PUBLIC;

--
-- Name: FUNCTION wish_collections_before_write(); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.wish_collections_before_write() FROM PUBLIC;

--
-- Name: FUNCTION wish_companion_rows(p_viewer uuid, p_ids uuid[]); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.wish_companion_rows(p_viewer uuid, p_ids uuid[]) FROM PUBLIC;

--
-- Name: FUNCTION wish_cook_ref(p_viewer uuid, p_cook_id uuid); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.wish_cook_ref(p_viewer uuid, p_cook_id uuid) FROM PUBLIC;

--
-- Name: FUNCTION wish_done_moment(p_user uuid, p_wish_id uuid); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.wish_done_moment(p_user uuid, p_wish_id uuid) FROM PUBLIC;

--
-- Name: FUNCTION wish_origin(p_user uuid, p_wish_id uuid); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.wish_origin(p_user uuid, p_wish_id uuid) FROM PUBLIC;

--
-- Name: FUNCTION wish_social(p_viewer uuid, p_ids uuid[]); Type: ACL; Schema: private; Owner: -
--

REVOKE ALL ON FUNCTION private.wish_social(p_viewer uuid, p_ids uuid[]) FROM PUBLIC;

--
-- Name: FUNCTION accept_join_request(p_id uuid, p_invite_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.accept_join_request(p_id uuid, p_invite_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.accept_join_request(p_id uuid, p_invite_id uuid) TO authenticated;

--
-- Name: TABLE comments; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT ON TABLE public.comments TO authenticated;

--
-- Name: FUNCTION add_comment(p_id uuid, p_post_id uuid, p_text text, p_parent_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.add_comment(p_id uuid, p_post_id uuid, p_text text, p_parent_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.add_comment(p_id uuid, p_post_id uuid, p_text text, p_parent_id uuid) TO authenticated;

--
-- Name: TABLE wishes; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT ON TABLE public.wishes TO authenticated;

--
-- Name: COLUMN wishes.note; Type: ACL; Schema: public; Owner: -
--

GRANT UPDATE(note) ON TABLE public.wishes TO authenticated;

--
-- Name: FUNCTION add_wish(p_id uuid, p_title text, p_note text, p_ancestor_id uuid, p_dish_id text, p_source_cook_id uuid, p_shared boolean, p_share_text text, p_source_wish_id uuid, p_collection_ids uuid[]); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.add_wish(p_id uuid, p_title text, p_note text, p_ancestor_id uuid, p_dish_id text, p_source_cook_id uuid, p_shared boolean, p_share_text text, p_source_wish_id uuid, p_collection_ids uuid[]) FROM PUBLIC;
GRANT ALL ON FUNCTION public.add_wish(p_id uuid, p_title text, p_note text, p_ancestor_id uuid, p_dish_id text, p_source_cook_id uuid, p_shared boolean, p_share_text text, p_source_wish_id uuid, p_collection_ids uuid[]) TO authenticated;

--
-- Name: FUNCTION admin_correct_dish(p_admin uuid, p_name text, p_dish_id text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.admin_correct_dish(p_admin uuid, p_name text, p_dish_id text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_correct_dish(p_admin uuid, p_name text, p_dish_id text) TO service_role;

--
-- Name: FUNCTION admin_create_invite(p_admin uuid, p_id uuid, p_note text, p_plan text, p_befriend_inviter boolean); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.admin_create_invite(p_admin uuid, p_id uuid, p_note text, p_plan text, p_befriend_inviter boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_create_invite(p_admin uuid, p_id uuid, p_note text, p_plan text, p_befriend_inviter boolean) TO service_role;

--
-- Name: FUNCTION admin_extend_invite(p_admin uuid, p_invite_id uuid, p_days integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.admin_extend_invite(p_admin uuid, p_invite_id uuid, p_days integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_extend_invite(p_admin uuid, p_invite_id uuid, p_days integer) TO service_role;

--
-- Name: FUNCTION admin_get_ai_protection(p_admin uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.admin_get_ai_protection(p_admin uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_get_ai_protection(p_admin uuid) TO service_role;

--
-- Name: FUNCTION admin_get_ai_usage(p_admin uuid, p_now timestamp with time zone); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.admin_get_ai_usage(p_admin uuid, p_now timestamp with time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_get_ai_usage(p_admin uuid, p_now timestamp with time zone) TO service_role;

--
-- Name: FUNCTION admin_get_config(p_admin uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.admin_get_config(p_admin uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_get_config(p_admin uuid) TO service_role;

--
-- Name: FUNCTION admin_get_engagement(p_admin uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.admin_get_engagement(p_admin uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_get_engagement(p_admin uuid) TO service_role;

--
-- Name: FUNCTION admin_get_gates(p_admin uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.admin_get_gates(p_admin uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_get_gates(p_admin uuid) TO service_role;

--
-- Name: FUNCTION admin_get_overview(p_admin uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.admin_get_overview(p_admin uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_get_overview(p_admin uuid) TO service_role;

--
-- Name: FUNCTION admin_get_perf(p_admin uuid, p_days integer, p_platform text, p_installed boolean); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.admin_get_perf(p_admin uuid, p_days integer, p_platform text, p_installed boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_get_perf(p_admin uuid, p_days integer, p_platform text, p_installed boolean) TO service_role;

--
-- Name: FUNCTION admin_get_product_metrics(p_admin uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.admin_get_product_metrics(p_admin uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_get_product_metrics(p_admin uuid) TO service_role;

--
-- Name: FUNCTION admin_is_admin(p_user uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.admin_is_admin(p_user uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_is_admin(p_user uuid) TO service_role;

--
-- Name: FUNCTION admin_list_ai_alerts(p_admin uuid, p_status text, p_limit integer, p_before timestamp with time zone); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.admin_list_ai_alerts(p_admin uuid, p_status text, p_limit integer, p_before timestamp with time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_list_ai_alerts(p_admin uuid, p_status text, p_limit integer, p_before timestamp with time zone) TO service_role;

--
-- Name: FUNCTION admin_list_ai_matched_dishes(p_admin uuid, p_limit integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.admin_list_ai_matched_dishes(p_admin uuid, p_limit integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_list_ai_matched_dishes(p_admin uuid, p_limit integer) TO service_role;

--
-- Name: FUNCTION admin_list_audit_logs(p_admin uuid, p_limit integer, p_before timestamp with time zone); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.admin_list_audit_logs(p_admin uuid, p_limit integer, p_before timestamp with time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_list_audit_logs(p_admin uuid, p_limit integer, p_before timestamp with time zone) TO service_role;

--
-- Name: FUNCTION admin_list_disputed_dishes(p_admin uuid, p_limit integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.admin_list_disputed_dishes(p_admin uuid, p_limit integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_list_disputed_dishes(p_admin uuid, p_limit integer) TO service_role;

--
-- Name: FUNCTION admin_list_errors(p_admin uuid, p_days integer, p_critical_only boolean); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.admin_list_errors(p_admin uuid, p_days integer, p_critical_only boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_list_errors(p_admin uuid, p_days integer, p_critical_only boolean) TO service_role;

--
-- Name: FUNCTION admin_list_feedback(p_admin uuid, p_status text, p_before_created_at timestamp with time zone, p_before_id uuid, p_limit integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.admin_list_feedback(p_admin uuid, p_status text, p_before_created_at timestamp with time zone, p_before_id uuid, p_limit integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_list_feedback(p_admin uuid, p_status text, p_before_created_at timestamp with time zone, p_before_id uuid, p_limit integer) TO service_role;

--
-- Name: FUNCTION admin_list_invites(p_admin uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.admin_list_invites(p_admin uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_list_invites(p_admin uuid) TO service_role;

--
-- Name: FUNCTION admin_list_seasonal_cards(p_admin uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.admin_list_seasonal_cards(p_admin uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_list_seasonal_cards(p_admin uuid) TO service_role;

--
-- Name: FUNCTION admin_list_unmatched_dishes(p_admin uuid, p_status text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.admin_list_unmatched_dishes(p_admin uuid, p_status text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_list_unmatched_dishes(p_admin uuid, p_status text) TO service_role;

--
-- Name: FUNCTION admin_list_users(p_admin uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.admin_list_users(p_admin uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_list_users(p_admin uuid) TO service_role;

--
-- Name: FUNCTION admin_mark_errors_seen(p_admin uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.admin_mark_errors_seen(p_admin uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_mark_errors_seen(p_admin uuid) TO service_role;

--
-- Name: FUNCTION admin_regenerate_invite(p_admin uuid, p_invite_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.admin_regenerate_invite(p_admin uuid, p_invite_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_regenerate_invite(p_admin uuid, p_invite_id uuid) TO service_role;

--
-- Name: FUNCTION admin_resolve_ai_alert(p_admin uuid, p_alert_id uuid, p_resolution text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.admin_resolve_ai_alert(p_admin uuid, p_alert_id uuid, p_resolution text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_resolve_ai_alert(p_admin uuid, p_alert_id uuid, p_resolution text) TO service_role;

--
-- Name: FUNCTION admin_resolve_feedback(p_admin uuid, p_id uuid, p_reply text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.admin_resolve_feedback(p_admin uuid, p_id uuid, p_reply text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_resolve_feedback(p_admin uuid, p_id uuid, p_reply text) TO service_role;

--
-- Name: FUNCTION admin_review_dish_name(p_admin uuid, p_name_key text, p_status text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.admin_review_dish_name(p_admin uuid, p_name_key text, p_status text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_review_dish_name(p_admin uuid, p_name_key text, p_status text) TO service_role;

--
-- Name: FUNCTION admin_revoke_invite(p_admin uuid, p_invite_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.admin_revoke_invite(p_admin uuid, p_invite_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_revoke_invite(p_admin uuid, p_invite_id uuid) TO service_role;

--
-- Name: FUNCTION admin_set_seasonal_link_hidden(p_admin uuid, p_id uuid, p_hidden boolean); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.admin_set_seasonal_link_hidden(p_admin uuid, p_id uuid, p_hidden boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_set_seasonal_link_hidden(p_admin uuid, p_id uuid, p_hidden boolean) TO service_role;

--
-- Name: FUNCTION admin_set_user_ai_paused(p_admin uuid, p_user_id uuid, p_paused boolean); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.admin_set_user_ai_paused(p_admin uuid, p_user_id uuid, p_paused boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_set_user_ai_paused(p_admin uuid, p_user_id uuid, p_paused boolean) TO service_role;

--
-- Name: FUNCTION admin_set_user_fair_use(p_admin uuid, p_user_id uuid, p_daily_usd numeric, p_monthly_usd numeric, p_clear boolean); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.admin_set_user_fair_use(p_admin uuid, p_user_id uuid, p_daily_usd numeric, p_monthly_usd numeric, p_clear boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_set_user_fair_use(p_admin uuid, p_user_id uuid, p_daily_usd numeric, p_monthly_usd numeric, p_clear boolean) TO service_role;

--
-- Name: FUNCTION admin_set_user_plan(p_admin uuid, p_user_id uuid, p_plan text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.admin_set_user_plan(p_admin uuid, p_user_id uuid, p_plan text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_set_user_plan(p_admin uuid, p_user_id uuid, p_plan text) TO service_role;

--
-- Name: FUNCTION admin_set_user_status(p_admin uuid, p_user_id uuid, p_status text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.admin_set_user_status(p_admin uuid, p_user_id uuid, p_status text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_set_user_status(p_admin uuid, p_user_id uuid, p_status text) TO service_role;

--
-- Name: FUNCTION admin_update_ai_protection(p_admin uuid, p_protection jsonb); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.admin_update_ai_protection(p_admin uuid, p_protection jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_update_ai_protection(p_admin uuid, p_protection jsonb) TO service_role;

--
-- Name: FUNCTION admin_update_config(p_admin uuid, p_max_users integer, p_soft_delete_retention_days integer, p_ai_enabled boolean, p_ai_monthly_budget_usd numeric, p_invite_quota integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.admin_update_config(p_admin uuid, p_max_users integer, p_soft_delete_retention_days integer, p_ai_enabled boolean, p_ai_monthly_budget_usd numeric, p_invite_quota integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_update_config(p_admin uuid, p_max_users integer, p_soft_delete_retention_days integer, p_ai_enabled boolean, p_ai_monthly_budget_usd numeric, p_invite_quota integer) TO service_role;

--
-- Name: FUNCTION admin_update_seasonal_card(p_admin uuid, p_id uuid, p_title text, p_body text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.admin_update_seasonal_card(p_admin uuid, p_id uuid, p_title text, p_body text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_update_seasonal_card(p_admin uuid, p_id uuid, p_title text, p_body text) TO service_role;

--
-- Name: FUNCTION ai_budget_state(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.ai_budget_state() FROM PUBLIC;
GRANT ALL ON FUNCTION public.ai_budget_state() TO service_role;

--
-- Name: FUNCTION ai_get_context(p_user uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.ai_get_context(p_user uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.ai_get_context(p_user uuid) TO service_role;

--
-- Name: FUNCTION ai_guard_check(p_user uuid, p_background boolean, p_now timestamp with time zone); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.ai_guard_check(p_user uuid, p_background boolean, p_now timestamp with time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION public.ai_guard_check(p_user uuid, p_background boolean, p_now timestamp with time zone) TO service_role;

--
-- Name: FUNCTION ai_record_outcome(p_user uuid, p_task text, p_outcome text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.ai_record_outcome(p_user uuid, p_task text, p_outcome text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.ai_record_outcome(p_user uuid, p_task text, p_outcome text) TO service_role;

--
-- Name: FUNCTION ai_record_usage(p_user uuid, p_task text, p_model text, p_input_tokens integer, p_output_tokens integer, p_cache_read_tokens integer, p_cache_write_tokens integer, p_cost_usd numeric, p_ok boolean, p_latency_ms integer, p_input_hash text, p_input_ratio integer, p_session_id text, p_now timestamp with time zone); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.ai_record_usage(p_user uuid, p_task text, p_model text, p_input_tokens integer, p_output_tokens integer, p_cache_read_tokens integer, p_cache_write_tokens integer, p_cost_usd numeric, p_ok boolean, p_latency_ms integer, p_input_hash text, p_input_ratio integer, p_session_id text, p_now timestamp with time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION public.ai_record_usage(p_user uuid, p_task text, p_model text, p_input_tokens integer, p_output_tokens integer, p_cache_read_tokens integer, p_cache_write_tokens integer, p_cost_usd numeric, p_ok boolean, p_latency_ms integer, p_input_hash text, p_input_ratio integer, p_session_id text, p_now timestamp with time zone) TO service_role;

--
-- Name: FUNCTION avatar_paths(p_user_ids uuid[]); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.avatar_paths(p_user_ids uuid[]) FROM PUBLIC;
GRANT ALL ON FUNCTION public.avatar_paths(p_user_ids uuid[]) TO authenticated;

--
-- Name: FUNCTION befriend_via_invite(p_token text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.befriend_via_invite(p_token text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.befriend_via_invite(p_token text) TO service_role;
GRANT ALL ON FUNCTION public.befriend_via_invite(p_token text) TO authenticated;

--
-- Name: FUNCTION block_user(p_user_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.block_user(p_user_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.block_user(p_user_id uuid) TO authenticated;

--
-- Name: FUNCTION calendar_dataset_response(p_id bigint); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.calendar_dataset_response(p_id bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION public.calendar_dataset_response(p_id bigint) TO service_role;

--
-- Name: FUNCTION can_import_google_avatar(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.can_import_google_avatar() FROM PUBLIC;
GRANT ALL ON FUNCTION public.can_import_google_avatar() TO service_role;
GRANT ALL ON FUNCTION public.can_import_google_avatar() TO authenticated;

--
-- Name: FUNCTION claim_background_jobs(p_kind text, p_limit integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.claim_background_jobs(p_kind text, p_limit integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.claim_background_jobs(p_kind text, p_limit integer) TO service_role;

--
-- Name: FUNCTION close_invite_card(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.close_invite_card() FROM PUBLIC;
GRANT ALL ON FUNCTION public.close_invite_card() TO service_role;
GRANT ALL ON FUNCTION public.close_invite_card() TO authenticated;

--
-- Name: FUNCTION close_prompt_card(p_kind text, p_done boolean); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.close_prompt_card(p_kind text, p_done boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.close_prompt_card(p_kind text, p_done boolean) TO authenticated;

--
-- Name: FUNCTION close_suggestion_card(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.close_suggestion_card() FROM PUBLIC;
GRANT ALL ON FUNCTION public.close_suggestion_card() TO service_role;
GRANT ALL ON FUNCTION public.close_suggestion_card() TO authenticated;

--
-- Name: FUNCTION comment_hearts(p_post_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.comment_hearts(p_post_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.comment_hearts(p_post_id uuid) TO authenticated;

--
-- Name: FUNCTION comment_reactors(p_comment_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.comment_reactors(p_comment_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.comment_reactors(p_comment_id uuid) TO authenticated;

--
-- Name: FUNCTION complete_dish_review(p_job uuid, p_items jsonb, p_model text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.complete_dish_review(p_job uuid, p_items jsonb, p_model text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.complete_dish_review(p_job uuid, p_items jsonb, p_model text) TO service_role;

--
-- Name: FUNCTION complete_google_signup(p_token text, p_display_name text, p_timezone text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.complete_google_signup(p_token text, p_display_name text, p_timezone text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.complete_google_signup(p_token text, p_display_name text, p_timezone text) TO service_role;
GRANT ALL ON FUNCTION public.complete_google_signup(p_token text, p_display_name text, p_timezone text) TO authenticated;

--
-- Name: FUNCTION complete_organize_cook(p_job uuid, p_result jsonb); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.complete_organize_cook(p_job uuid, p_result jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.complete_organize_cook(p_job uuid, p_result jsonb) TO service_role;

--
-- Name: FUNCTION complete_seasonal_draft(p_job uuid, p_title text, p_body text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.complete_seasonal_draft(p_job uuid, p_title text, p_body text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.complete_seasonal_draft(p_job uuid, p_title text, p_body text) TO service_role;

--
-- Name: FUNCTION complete_seasonal_links(p_job uuid, p_links jsonb); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.complete_seasonal_links(p_job uuid, p_links jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.complete_seasonal_links(p_job uuid, p_links jsonb) TO service_role;

--
-- Name: FUNCTION cook_also_cooked_list(p_cook_id uuid, p_before_on date, p_before_id uuid, p_limit integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.cook_also_cooked_list(p_cook_id uuid, p_before_on date, p_before_id uuid, p_limit integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.cook_also_cooked_list(p_cook_id uuid, p_before_on date, p_before_id uuid, p_limit integer) TO authenticated;

--
-- Name: FUNCTION cook_my_cooked(p_cook_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.cook_my_cooked(p_cook_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.cook_my_cooked(p_cook_id uuid) TO authenticated;

--
-- Name: FUNCTION cook_my_cooked_list(p_cook_id uuid, p_before_on date, p_before_id uuid, p_limit integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.cook_my_cooked_list(p_cook_id uuid, p_before_on date, p_before_id uuid, p_limit integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.cook_my_cooked_list(p_cook_id uuid, p_before_on date, p_before_id uuid, p_limit integer) TO authenticated;

--
-- Name: FUNCTION cook_my_wish(p_cook_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.cook_my_wish(p_cook_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.cook_my_wish(p_cook_id uuid) TO authenticated;

--
-- Name: FUNCTION cook_page_extras(p_cook_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.cook_page_extras(p_cook_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.cook_page_extras(p_cook_id uuid) TO authenticated;

--
-- Name: FUNCTION cook_uses(p_cook_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.cook_uses(p_cook_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.cook_uses(p_cook_id uuid) TO authenticated;

--
-- Name: FUNCTION create_invite(p_id uuid, p_note text, p_plan text, p_befriend_inviter boolean, p_invited_by uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.create_invite(p_id uuid, p_note text, p_plan text, p_befriend_inviter boolean, p_invited_by uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.create_invite(p_id uuid, p_note text, p_plan text, p_befriend_inviter boolean, p_invited_by uuid) TO service_role;
GRANT ALL ON FUNCTION public.create_invite(p_id uuid, p_note text, p_plan text, p_befriend_inviter boolean, p_invited_by uuid) TO authenticated;

--
-- Name: TABLE wish_collections; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT ON TABLE public.wish_collections TO authenticated;

--
-- Name: FUNCTION create_wish_collection(p_id uuid, p_name text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.create_wish_collection(p_id uuid, p_name text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.create_wish_collection(p_id uuid, p_name text) TO authenticated;

--
-- Name: FUNCTION delete_comment(p_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.delete_comment(p_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.delete_comment(p_id uuid) TO authenticated;

--
-- Name: FUNCTION delete_cook(p_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.delete_cook(p_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.delete_cook(p_id uuid) TO authenticated;

--
-- Name: FUNCTION delete_wish(p_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.delete_wish(p_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.delete_wish(p_id uuid) TO authenticated;

--
-- Name: FUNCTION delete_wish_collection(p_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.delete_wish_collection(p_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.delete_wish_collection(p_id uuid) TO authenticated;

--
-- Name: FUNCTION deletion_retention_days(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.deletion_retention_days() FROM PUBLIC;
GRANT ALL ON FUNCTION public.deletion_retention_days() TO service_role;
GRANT ALL ON FUNCTION public.deletion_retention_days() TO authenticated;

--
-- Name: FUNCTION discard_draft(p_id uuid, p_expected_updated_at timestamp with time zone); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.discard_draft(p_id uuid, p_expected_updated_at timestamp with time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION public.discard_draft(p_id uuid, p_expected_updated_at timestamp with time zone) TO authenticated;

--
-- Name: FUNCTION dish_name_in_text(p_text text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.dish_name_in_text(p_text text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.dish_name_in_text(p_text text) TO authenticated;

--
-- Name: FUNCTION dish_review_context(p_job uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.dish_review_context(p_job uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.dish_review_context(p_job uuid) TO service_role;

--
-- Name: FUNCTION dismiss_friend_suggestion(p_user_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.dismiss_friend_suggestion(p_user_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.dismiss_friend_suggestion(p_user_id uuid) TO authenticated;

--
-- Name: FUNCTION dismiss_join_request(p_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.dismiss_join_request(p_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.dismiss_join_request(p_id uuid) TO authenticated;

--
-- Name: FUNCTION draft_expiry(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.draft_expiry() FROM PUBLIC;
GRANT ALL ON FUNCTION public.draft_expiry() TO service_role;
GRANT ALL ON FUNCTION public.draft_expiry() TO authenticated;

--
-- Name: TABLE share_links; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT ON TABLE public.share_links TO authenticated;

--
-- Name: FUNCTION enable_public_share(p_cook_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.enable_public_share(p_cook_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.enable_public_share(p_cook_id uuid) TO authenticated;

--
-- Name: FUNCTION fail_background_job(p_id uuid, p_code text, p_retry boolean); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.fail_background_job(p_id uuid, p_code text, p_retry boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.fail_background_job(p_id uuid, p_code text, p_retry boolean) TO service_role;

--
-- Name: FUNCTION feed_page(p_before_published_at timestamp with time zone, p_before_id uuid, p_limit integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.feed_page(p_before_published_at timestamp with time zone, p_before_id uuid, p_limit integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.feed_page(p_before_published_at timestamp with time zone, p_before_id uuid, p_limit integer) TO service_role;
GRANT ALL ON FUNCTION public.feed_page(p_before_published_at timestamp with time zone, p_before_id uuid, p_limit integer) TO authenticated;

--
-- Name: FUNCTION feed_recap(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.feed_recap() FROM PUBLIC;
GRANT ALL ON FUNCTION public.feed_recap() TO authenticated;

--
-- Name: FUNCTION feed_recap_peek(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.feed_recap_peek() FROM PUBLIC;
GRANT ALL ON FUNCTION public.feed_recap_peek() TO authenticated;

--
-- Name: FUNCTION feed_status(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.feed_status() FROM PUBLIC;
GRANT ALL ON FUNCTION public.feed_status() TO authenticated;

--
-- Name: TABLE ancestors; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT ON TABLE public.ancestors TO authenticated;

--
-- Name: FUNCTION find_ancestor(p_key text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.find_ancestor(p_key text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.find_ancestor(p_key text) TO service_role;

--
-- Name: FUNCTION find_by_friend_code(p_code text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.find_by_friend_code(p_code text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.find_by_friend_code(p_code text) TO authenticated;

--
-- Name: FUNCTION friend_suggestions(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.friend_suggestions() FROM PUBLIC;
GRANT ALL ON FUNCTION public.friend_suggestions() TO authenticated;

--
-- Name: FUNCTION has_new_suggestions(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.has_new_suggestions() FROM PUBLIC;
GRANT ALL ON FUNCTION public.has_new_suggestions() TO service_role;
GRANT ALL ON FUNCTION public.has_new_suggestions() TO authenticated;

--
-- Name: FUNCTION has_unread_notifications(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.has_unread_notifications() FROM PUBLIC;
GRANT ALL ON FUNCTION public.has_unread_notifications() TO authenticated;

--
-- Name: FUNCTION hide_welcome_post(p_post_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.hide_welcome_post(p_post_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.hide_welcome_post(p_post_id uuid) TO authenticated;

--
-- Name: FUNCTION hook_before_user_created(event jsonb); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.hook_before_user_created(event jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.hook_before_user_created(event jsonb) TO service_role;
GRANT ALL ON FUNCTION public.hook_before_user_created(event jsonb) TO supabase_auth_admin;

--
-- Name: FUNCTION invite_card(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.invite_card() FROM PUBLIC;
GRANT ALL ON FUNCTION public.invite_card() TO service_role;
GRANT ALL ON FUNCTION public.invite_card() TO authenticated;

--
-- Name: FUNCTION invite_inviter_name(p_invite_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.invite_inviter_name(p_invite_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.invite_inviter_name(p_invite_id uuid) TO service_role;

--
-- Name: FUNCTION invite_preview(p_invite_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.invite_preview(p_invite_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.invite_preview(p_invite_id uuid) TO service_role;

--
-- Name: FUNCTION list_ancestors_to_refresh(p_after uuid, p_limit integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.list_ancestors_to_refresh(p_after uuid, p_limit integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.list_ancestors_to_refresh(p_after uuid, p_limit integer) TO service_role;

--
-- Name: FUNCTION list_stale_feedback_screenshots(p_limit integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.list_stale_feedback_screenshots(p_limit integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.list_stale_feedback_screenshots(p_limit integer) TO service_role;

--
-- Name: FUNCTION list_stale_share_previews(p_limit integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.list_stale_share_previews(p_limit integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.list_stale_share_previews(p_limit integer) TO service_role;

--
-- Name: FUNCTION log_error(p_kind text, p_location text, p_severity text, p_app_version text, p_platform text); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.log_error(p_kind text, p_location text, p_severity text, p_app_version text, p_platform text) TO service_role;
GRANT ALL ON FUNCTION public.log_error(p_kind text, p_location text, p_severity text, p_app_version text, p_platform text) TO authenticated;

--
-- Name: FUNCTION look_invite_suggestions(p_wish_id uuid, p_cook_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.look_invite_suggestions(p_wish_id uuid, p_cook_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.look_invite_suggestions(p_wish_id uuid, p_cook_id uuid) TO authenticated;

--
-- Name: FUNCTION mark_feed_recap_seen(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.mark_feed_recap_seen() FROM PUBLIC;
GRANT ALL ON FUNCTION public.mark_feed_recap_seen() TO authenticated;

--
-- Name: FUNCTION mark_feed_seen(p_post_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.mark_feed_seen(p_post_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.mark_feed_seen(p_post_id uuid) TO authenticated;

--
-- Name: FUNCTION mark_feedback_screenshots_deleted(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.mark_feedback_screenshots_deleted() FROM PUBLIC;
GRANT ALL ON FUNCTION public.mark_feedback_screenshots_deleted() TO service_role;

--
-- Name: FUNCTION mark_notifications_read(p_ids uuid[]); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.mark_notifications_read(p_ids uuid[]) FROM PUBLIC;
GRANT ALL ON FUNCTION public.mark_notifications_read(p_ids uuid[]) TO authenticated;

--
-- Name: FUNCTION mark_notifications_seen(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.mark_notifications_seen() FROM PUBLIC;
GRANT ALL ON FUNCTION public.mark_notifications_seen() TO authenticated;

--
-- Name: FUNCTION mark_suggestions_seen(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.mark_suggestions_seen() FROM PUBLIC;
GRANT ALL ON FUNCTION public.mark_suggestions_seen() TO service_role;
GRANT ALL ON FUNCTION public.mark_suggestions_seen() TO authenticated;

--
-- Name: FUNCTION mark_wish_done(p_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.mark_wish_done(p_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.mark_wish_done(p_id uuid) TO authenticated;

--
-- Name: FUNCTION mutual_friends_preview(p_user_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.mutual_friends_preview(p_user_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.mutual_friends_preview(p_user_id uuid) TO authenticated;

--
-- Name: FUNCTION my_blocks(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.my_blocks() FROM PUBLIC;
GRANT ALL ON FUNCTION public.my_blocks() TO authenticated;

--
-- Name: FUNCTION my_dishes(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.my_dishes() FROM PUBLIC;
GRANT ALL ON FUNCTION public.my_dishes() TO authenticated;

--
-- Name: FUNCTION my_feedback(p_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.my_feedback(p_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.my_feedback(p_id uuid) TO authenticated;

--
-- Name: FUNCTION my_friend_cards(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.my_friend_cards() FROM PUBLIC;
GRANT ALL ON FUNCTION public.my_friend_cards() TO authenticated;

--
-- Name: FUNCTION my_friend_code(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.my_friend_code() FROM PUBLIC;
GRANT ALL ON FUNCTION public.my_friend_code() TO authenticated;

--
-- Name: FUNCTION my_friend_requests(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.my_friend_requests() FROM PUBLIC;
GRANT ALL ON FUNCTION public.my_friend_requests() TO authenticated;

--
-- Name: FUNCTION my_friends(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.my_friends() FROM PUBLIC;
GRANT ALL ON FUNCTION public.my_friends() TO authenticated;

--
-- Name: FUNCTION my_inviter(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.my_inviter() FROM PUBLIC;
GRANT ALL ON FUNCTION public.my_inviter() TO service_role;
GRANT ALL ON FUNCTION public.my_inviter() TO authenticated;

--
-- Name: FUNCTION my_invites(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.my_invites() FROM PUBLIC;
GRANT ALL ON FUNCTION public.my_invites() TO service_role;
GRANT ALL ON FUNCTION public.my_invites() TO authenticated;

--
-- Name: FUNCTION my_join_requests(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.my_join_requests() FROM PUBLIC;
GRANT ALL ON FUNCTION public.my_join_requests() TO authenticated;

--
-- Name: FUNCTION my_notifications(p_before_updated_at timestamp with time zone, p_before_id uuid, p_limit integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.my_notifications(p_before_updated_at timestamp with time zone, p_before_id uuid, p_limit integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.my_notifications(p_before_updated_at timestamp with time zone, p_before_id uuid, p_limit integer) TO service_role;
GRANT ALL ON FUNCTION public.my_notifications(p_before_updated_at timestamp with time zone, p_before_id uuid, p_limit integer) TO authenticated;

--
-- Name: FUNCTION my_sent_friend_requests(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.my_sent_friend_requests() FROM PUBLIC;
GRANT ALL ON FUNCTION public.my_sent_friend_requests() TO authenticated;

--
-- Name: FUNCTION my_wish_collections(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.my_wish_collections() FROM PUBLIC;
GRANT ALL ON FUNCTION public.my_wish_collections() TO authenticated;

--
-- Name: FUNCTION my_wish_list(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.my_wish_list() FROM PUBLIC;
GRANT ALL ON FUNCTION public.my_wish_list() TO service_role;
GRANT ALL ON FUNCTION public.my_wish_list() TO authenticated;

--
-- Name: FUNCTION open_share_link(p_token text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.open_share_link(p_token text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.open_share_link(p_token text) TO authenticated;

--
-- Name: FUNCTION organize_cook_context(p_job uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.organize_cook_context(p_job uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.organize_cook_context(p_job uuid) TO service_role;

--
-- Name: FUNCTION person_dishes(p_user_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.person_dishes(p_user_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.person_dishes(p_user_id uuid) TO authenticated;

--
-- Name: FUNCTION person_page(p_user_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.person_page(p_user_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.person_page(p_user_id uuid) TO authenticated;

--
-- Name: FUNCTION person_wishes(p_user_id uuid, p_before_published_at timestamp with time zone, p_before_id uuid, p_limit integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.person_wishes(p_user_id uuid, p_before_published_at timestamp with time zone, p_before_id uuid, p_limit integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.person_wishes(p_user_id uuid, p_before_published_at timestamp with time zone, p_before_id uuid, p_limit integer) TO authenticated;

--
-- Name: FUNCTION post_card(p_post_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.post_card(p_post_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.post_card(p_post_id uuid) TO authenticated;

--
-- Name: FUNCTION post_reactors(p_post_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.post_reactors(p_post_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.post_reactors(p_post_id uuid) TO authenticated;

--
-- Name: FUNCTION post_social(p_post_ids uuid[]); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.post_social(p_post_ids uuid[]) FROM PUBLIC;
GRANT ALL ON FUNCTION public.post_social(p_post_ids uuid[]) TO authenticated;

--
-- Name: FUNCTION prompt_card(p_kind text, p_asked boolean); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.prompt_card(p_kind text, p_asked boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.prompt_card(p_kind text, p_asked boolean) TO authenticated;

--
-- Name: FUNCTION public_cook(p_token text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.public_cook(p_token text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.public_cook(p_token text) TO service_role;

--
-- Name: FUNCTION public_cook_og(p_token text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.public_cook_og(p_token text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.public_cook_og(p_token text) TO service_role;

--
-- Name: FUNCTION publish_cook(p_id uuid, p_expected_updated_at timestamp with time zone, p_photos jsonb); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.publish_cook(p_id uuid, p_expected_updated_at timestamp with time zone, p_photos jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.publish_cook(p_id uuid, p_expected_updated_at timestamp with time zone, p_photos jsonb) TO authenticated;

--
-- Name: FUNCTION push_prepare(p_notification_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.push_prepare(p_notification_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.push_prepare(p_notification_id uuid) TO service_role;

--
-- Name: FUNCTION push_prepare_seasonal(p_card_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.push_prepare_seasonal(p_card_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.push_prepare_seasonal(p_card_id uuid) TO service_role;

--
-- Name: FUNCTION push_report(p_results jsonb); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.push_report(p_results jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.push_report(p_results jsonb) TO service_role;

--
-- Name: FUNCTION rate_check(p_user uuid, p_scope text, p_per_minute integer, p_per_hour integer, p_now timestamp with time zone); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.rate_check(p_user uuid, p_scope text, p_per_minute integer, p_per_hour integer, p_now timestamp with time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rate_check(p_user uuid, p_scope text, p_per_minute integer, p_per_hour integer, p_now timestamp with time zone) TO service_role;

--
-- Name: FUNCTION redeem_invite_code(p_source_hash text, p_code_hash text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.redeem_invite_code(p_source_hash text, p_code_hash text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.redeem_invite_code(p_source_hash text, p_code_hash text) TO service_role;

--
-- Name: FUNCTION regenerate_friend_code(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.regenerate_friend_code() FROM PUBLIC;
GRANT ALL ON FUNCTION public.regenerate_friend_code() TO authenticated;

--
-- Name: FUNCTION release_background_jobs(p_ids uuid[], p_delay_seconds integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.release_background_jobs(p_ids uuid[], p_delay_seconds integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.release_background_jobs(p_ids uuid[], p_delay_seconds integer) TO service_role;

--
-- Name: FUNCTION remove_friend(p_friend_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.remove_friend(p_friend_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.remove_friend(p_friend_id uuid) TO authenticated;

--
-- Name: FUNCTION rename_wish_collection(p_id uuid, p_name text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.rename_wish_collection(p_id uuid, p_name text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rename_wish_collection(p_id uuid, p_name text) TO authenticated;

--
-- Name: FUNCTION request_calendar_dataset(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.request_calendar_dataset() FROM PUBLIC;
GRANT ALL ON FUNCTION public.request_calendar_dataset() TO service_role;

--
-- Name: FUNCTION respond_friend_request(p_friendship_id uuid, p_accept boolean); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.respond_friend_request(p_friendship_id uuid, p_accept boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.respond_friend_request(p_friendship_id uuid, p_accept boolean) TO authenticated;

--
-- Name: TABLE cooks; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT ON TABLE public.cooks TO authenticated;

--
-- Name: FUNCTION restore_cook(p_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.restore_cook(p_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.restore_cook(p_id uuid) TO authenticated;

--
-- Name: FUNCTION restore_wish(p_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.restore_wish(p_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.restore_wish(p_id uuid) TO authenticated;

--
-- Name: FUNCTION restore_wish_collection(p_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.restore_wish_collection(p_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.restore_wish_collection(p_id uuid) TO authenticated;

--
-- Name: FUNCTION revoke_invite(p_invite_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.revoke_invite(p_invite_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.revoke_invite(p_invite_id uuid) TO service_role;
GRANT ALL ON FUNCTION public.revoke_invite(p_invite_id uuid) TO authenticated;

--
-- Name: FUNCTION save_calendar_days(p_days jsonb, p_job uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.save_calendar_days(p_days jsonb, p_job uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.save_calendar_days(p_days jsonb, p_job uuid) TO service_role;

--
-- Name: FUNCTION save_cook(p_id uuid, p_expected_updated_at timestamp with time zone, p_fields jsonb, p_version jsonb, p_photos jsonb, p_sources jsonb, p_look_invites uuid[]); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.save_cook(p_id uuid, p_expected_updated_at timestamp with time zone, p_fields jsonb, p_version jsonb, p_photos jsonb, p_sources jsonb, p_look_invites uuid[]) FROM PUBLIC;
GRANT ALL ON FUNCTION public.save_cook(p_id uuid, p_expected_updated_at timestamp with time zone, p_fields jsonb, p_version jsonb, p_photos jsonb, p_sources jsonb, p_look_invites uuid[]) TO authenticated;

--
-- Name: FUNCTION seasonal_card_months(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.seasonal_card_months() FROM PUBLIC;
GRANT ALL ON FUNCTION public.seasonal_card_months() TO service_role;
GRANT ALL ON FUNCTION public.seasonal_card_months() TO authenticated;

--
-- Name: FUNCTION seasonal_card_page(p_year integer, p_month integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.seasonal_card_page(p_year integer, p_month integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.seasonal_card_page(p_year integer, p_month integer) TO service_role;
GRANT ALL ON FUNCTION public.seasonal_card_page(p_year integer, p_month integer) TO authenticated;

--
-- Name: FUNCTION seasonal_draft_context(p_job uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.seasonal_draft_context(p_job uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.seasonal_draft_context(p_job uuid) TO service_role;

--
-- Name: FUNCTION seasonal_links_context(p_job uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.seasonal_links_context(p_job uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.seasonal_links_context(p_job uuid) TO service_role;

--
-- Name: FUNCTION send_friend_request(p_user_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.send_friend_request(p_user_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.send_friend_request(p_user_id uuid) TO authenticated;

--
-- Name: FUNCTION send_friend_request_by_code(p_code text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.send_friend_request_by_code(p_code text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.send_friend_request_by_code(p_code text) TO authenticated;

--
-- Name: FUNCTION set_avatar(p_photo_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.set_avatar(p_photo_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.set_avatar(p_photo_id uuid) TO service_role;
GRANT ALL ON FUNCTION public.set_avatar(p_photo_id uuid) TO authenticated;

--
-- Name: FUNCTION set_friend_look_muted(p_friend_id uuid, p_muted boolean); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.set_friend_look_muted(p_friend_id uuid, p_muted boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.set_friend_look_muted(p_friend_id uuid, p_muted boolean) TO authenticated;

--
-- Name: FUNCTION set_friend_muted(p_friend_id uuid, p_muted boolean); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.set_friend_muted(p_friend_id uuid, p_muted boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.set_friend_muted(p_friend_id uuid, p_muted boolean) TO authenticated;

--
-- Name: FUNCTION set_invite_code(p_invite_id uuid, p_code_hash text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.set_invite_code(p_invite_id uuid, p_code_hash text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.set_invite_code(p_invite_id uuid, p_code_hash text) TO service_role;

--
-- Name: FUNCTION set_share_preview(p_cook_id uuid, p_image_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.set_share_preview(p_cook_id uuid, p_image_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.set_share_preview(p_cook_id uuid, p_image_id uuid) TO authenticated;

--
-- Name: TABLE versions; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT ON TABLE public.versions TO authenticated;

--
-- Name: FUNCTION set_version_label(p_version uuid, p_label text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.set_version_label(p_version uuid, p_label text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.set_version_label(p_version uuid, p_label text) TO authenticated;

--
-- Name: FUNCTION set_wish_shared(p_id uuid, p_shared boolean, p_share_text text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.set_wish_shared(p_id uuid, p_shared boolean, p_share_text text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.set_wish_shared(p_id uuid, p_shared boolean, p_share_text text) TO authenticated;

--
-- Name: FUNCTION setup_new_user(p_user_id uuid, p_display_name text, p_timezone text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.setup_new_user(p_user_id uuid, p_display_name text, p_timezone text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.setup_new_user(p_user_id uuid, p_display_name text, p_timezone text) TO service_role;

--
-- Name: FUNCTION shared_dishes(p_user_id uuid, p_kind text, p_limit integer, p_before jsonb); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.shared_dishes(p_user_id uuid, p_kind text, p_limit integer, p_before jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.shared_dishes(p_user_id uuid, p_kind text, p_limit integer, p_before jsonb) TO authenticated;

--
-- Name: FUNCTION show_prompt_card(p_kind text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.show_prompt_card(p_kind text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.show_prompt_card(p_kind text) TO authenticated;

--
-- Name: FUNCTION show_suggestion_card(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.show_suggestion_card() FROM PUBLIC;
GRANT ALL ON FUNCTION public.show_suggestion_card() TO service_role;
GRANT ALL ON FUNCTION public.show_suggestion_card() TO authenticated;

--
-- Name: FUNCTION star_cook(p_version uuid, p_cook uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.star_cook(p_version uuid, p_cook uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.star_cook(p_version uuid, p_cook uuid) TO authenticated;

--
-- Name: FUNCTION stop_public_share(p_cook_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.stop_public_share(p_cook_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.stop_public_share(p_cook_id uuid) TO authenticated;

--
-- Name: FUNCTION submit_feedback(p_id uuid, p_kind text, p_message text, p_screenshot_count integer, p_app_version text, p_platform text, p_installed boolean); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.submit_feedback(p_id uuid, p_kind text, p_message text, p_screenshot_count integer, p_app_version text, p_platform text, p_installed boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.submit_feedback(p_id uuid, p_kind text, p_message text, p_screenshot_count integer, p_app_version text, p_platform text, p_installed boolean) TO authenticated;

--
-- Name: FUNCTION submit_join_request(p_token text, p_name text, p_source_hash text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.submit_join_request(p_token text, p_name text, p_source_hash text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.submit_join_request(p_token text, p_name text, p_source_hash text) TO service_role;

--
-- Name: FUNCTION subscribe_push(p_endpoint text, p_p256dh text, p_auth_secret text, p_platform text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.subscribe_push(p_endpoint text, p_p256dh text, p_auth_secret text, p_platform text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.subscribe_push(p_endpoint text, p_p256dh text, p_auth_secret text, p_platform text) TO authenticated;

--
-- Name: FUNCTION suggest_dish_names(p_query text, p_limit integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.suggest_dish_names(p_query text, p_limit integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.suggest_dish_names(p_query text, p_limit integer) TO authenticated;

--
-- Name: FUNCTION suggestion_card(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.suggestion_card() FROM PUBLIC;
GRANT ALL ON FUNCTION public.suggestion_card() TO service_role;
GRANT ALL ON FUNCTION public.suggestion_card() TO authenticated;

--
-- Name: FUNCTION text_limits(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.text_limits() FROM PUBLIC;
GRANT ALL ON FUNCTION public.text_limits() TO service_role;
GRANT ALL ON FUNCTION public.text_limits() TO authenticated;

--
-- Name: FUNCTION toggle_comment_reaction(p_comment_id uuid, p_kind text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.toggle_comment_reaction(p_comment_id uuid, p_kind text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.toggle_comment_reaction(p_comment_id uuid, p_kind text) TO authenticated;

--
-- Name: FUNCTION toggle_reaction(p_post_id uuid, p_kind text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.toggle_reaction(p_post_id uuid, p_kind text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.toggle_reaction(p_post_id uuid, p_kind text) TO authenticated;

--
-- Name: FUNCTION track_events(p_user_id uuid, p_app_version text, p_platform text, p_installed boolean, p_events jsonb, p_dropped integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.track_events(p_user_id uuid, p_app_version text, p_platform text, p_installed boolean, p_events jsonb, p_dropped integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.track_events(p_user_id uuid, p_app_version text, p_platform text, p_installed boolean, p_events jsonb, p_dropped integer) TO service_role;

--
-- Name: FUNCTION track_perf(p_user_id uuid, p_app_version text, p_build_id text, p_platform text, p_installed boolean, p_samples jsonb); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.track_perf(p_user_id uuid, p_app_version text, p_build_id text, p_platform text, p_installed boolean, p_samples jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.track_perf(p_user_id uuid, p_app_version text, p_build_id text, p_platform text, p_installed boolean, p_samples jsonb) TO service_role;

--
-- Name: FUNCTION unblock_user(p_user_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.unblock_user(p_user_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.unblock_user(p_user_id uuid) TO authenticated;

--
-- Name: FUNCTION unmark_wish_done(p_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.unmark_wish_done(p_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.unmark_wish_done(p_id uuid) TO authenticated;

--
-- Name: FUNCTION unsubscribe_push(p_endpoint text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.unsubscribe_push(p_endpoint text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.unsubscribe_push(p_endpoint text) TO authenticated;

--
-- Name: FUNCTION update_comment(p_id uuid, p_text text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.update_comment(p_id uuid, p_text text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.update_comment(p_id uuid, p_text text) TO authenticated;

--
-- Name: FUNCTION update_cook(p_id uuid, p_expected_updated_at timestamp with time zone, p_fields jsonb, p_sources jsonb, p_photos jsonb); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.update_cook(p_id uuid, p_expected_updated_at timestamp with time zone, p_fields jsonb, p_sources jsonb, p_photos jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.update_cook(p_id uuid, p_expected_updated_at timestamp with time zone, p_fields jsonb, p_sources jsonb, p_photos jsonb) TO authenticated;

--
-- Name: FUNCTION update_wish_collection_items(p_collection_id uuid, p_add uuid[], p_remove uuid[]); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.update_wish_collection_items(p_collection_id uuid, p_add uuid[], p_remove uuid[]) FROM PUBLIC;
GRANT ALL ON FUNCTION public.update_wish_collection_items(p_collection_id uuid, p_add uuid[], p_remove uuid[]) TO authenticated;

--
-- Name: FUNCTION upsert_ancestor(p_key text, p_url text, p_kind text, p_title text, p_thumbnail_url text, p_site_name text, p_domain text, p_embeddable boolean, p_fetch_status text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.upsert_ancestor(p_key text, p_url text, p_kind text, p_title text, p_thumbnail_url text, p_site_name text, p_domain text, p_embeddable boolean, p_fetch_status text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.upsert_ancestor(p_key text, p_url text, p_kind text, p_title text, p_thumbnail_url text, p_site_name text, p_domain text, p_embeddable boolean, p_fetch_status text) TO service_role;

--
-- Name: FUNCTION version_history(p_version uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.version_history(p_version uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.version_history(p_version uuid) TO authenticated;

--
-- Name: FUNCTION wish_companions(p_wish_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.wish_companions(p_wish_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.wish_companions(p_wish_id uuid) TO authenticated;

--
-- Name: FUNCTION wish_list_social(p_ids uuid[]); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.wish_list_social(p_ids uuid[]) FROM PUBLIC;
GRANT ALL ON FUNCTION public.wish_list_social(p_ids uuid[]) TO authenticated;

--
-- Name: TABLE analytics_identities; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.analytics_identities TO service_role;

--
-- Name: TABLE app_config; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.app_config TO service_role;

--
-- Name: TABLE background_jobs; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.background_jobs TO service_role;

--
-- Name: TABLE blocks; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT ON TABLE public.blocks TO authenticated;

--
-- Name: TABLE calendar_days; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.calendar_days TO service_role;

--
-- Name: TABLE comment_reactions; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT ON TABLE public.comment_reactions TO authenticated;

--
-- Name: TABLE cook_diffs; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT ON TABLE public.cook_diffs TO authenticated;

--
-- Name: TABLE cook_look_invites; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT ON TABLE public.cook_look_invites TO authenticated;

--
-- Name: TABLE cook_sources; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT ON TABLE public.cook_sources TO authenticated;

--
-- Name: TABLE dict_calendar; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.dict_calendar TO service_role;
GRANT SELECT ON TABLE public.dict_calendar TO authenticated;

--
-- Name: TABLE dict_equipment_types; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.dict_equipment_types TO service_role;
GRANT SELECT ON TABLE public.dict_equipment_types TO authenticated;

--
-- Name: TABLE dict_ingredient_guides; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.dict_ingredient_guides TO service_role;
GRANT SELECT ON TABLE public.dict_ingredient_guides TO authenticated;

--
-- Name: TABLE dict_ingredients; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.dict_ingredients TO service_role;
GRANT SELECT ON TABLE public.dict_ingredients TO authenticated;

--
-- Name: TABLE dict_techniques; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.dict_techniques TO service_role;
GRANT SELECT ON TABLE public.dict_techniques TO authenticated;

--
-- Name: TABLE dict_version; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.dict_version TO service_role;
GRANT SELECT ON TABLE public.dict_version TO authenticated;

--
-- Name: TABLE dishes; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.dishes TO service_role;
GRANT SELECT ON TABLE public.dishes TO authenticated;

--
-- Name: TABLE entitlements; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.entitlements TO service_role;
GRANT SELECT ON TABLE public.entitlements TO authenticated;

--
-- Name: TABLE error_logs; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.error_logs TO service_role;

--
-- Name: SEQUENCE friend_code_lookups_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.friend_code_lookups_id_seq TO service_role;

--
-- Name: TABLE friend_codes; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT ON TABLE public.friend_codes TO authenticated;

--
-- Name: TABLE friend_preferences; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT ON TABLE public.friend_preferences TO authenticated;

--
-- Name: TABLE friendships; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT ON TABLE public.friendships TO authenticated;

--
-- Name: TABLE invite_code_attempts; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.invite_code_attempts TO service_role;

--
-- Name: TABLE invites; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.invites TO service_role;

--
-- Name: TABLE photos; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.photos TO service_role;
GRANT SELECT ON TABLE public.photos TO authenticated;

--
-- Name: TABLE posts; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT ON TABLE public.posts TO authenticated;

--
-- Name: TABLE product_events; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.product_events TO service_role;

--
-- Name: TABLE push_subscriptions; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.push_subscriptions TO service_role;
GRANT DELETE ON TABLE public.push_subscriptions TO authenticated;

--
-- Name: COLUMN push_subscriptions.id; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(id) ON TABLE public.push_subscriptions TO authenticated;

--
-- Name: COLUMN push_subscriptions.user_id; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(user_id) ON TABLE public.push_subscriptions TO authenticated;

--
-- Name: COLUMN push_subscriptions.platform; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(platform) ON TABLE public.push_subscriptions TO authenticated;

--
-- Name: COLUMN push_subscriptions.created_at; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT(created_at) ON TABLE public.push_subscriptions TO authenticated;

--
-- Name: TABLE reactions; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT ON TABLE public.reactions TO authenticated;

--
-- Name: TABLE seasonal_cards; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.seasonal_cards TO service_role;
GRANT SELECT ON TABLE public.seasonal_cards TO authenticated;

--
-- Name: TABLE seasonal_links; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.seasonal_links TO service_role;

--
-- Name: TABLE user_identities; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.user_identities TO service_role;
GRANT SELECT ON TABLE public.user_identities TO authenticated;

--
-- Name: COLUMN user_identities.display_name; Type: ACL; Schema: public; Owner: -
--

GRANT UPDATE(display_name) ON TABLE public.user_identities TO authenticated;

--
-- Name: COLUMN user_identities.bio; Type: ACL; Schema: public; Owner: -
--

GRANT UPDATE(bio) ON TABLE public.user_identities TO authenticated;

--
-- Name: TABLE user_profiles; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.user_profiles TO service_role;

--
-- Name: TABLE user_settings; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.user_settings TO service_role;
GRANT SELECT ON TABLE public.user_settings TO authenticated;

--
-- Name: COLUMN user_settings.analytics_opt_out; Type: ACL; Schema: public; Owner: -
--

GRANT UPDATE(analytics_opt_out) ON TABLE public.user_settings TO authenticated;

--
-- Name: COLUMN user_settings.onboarding_completed_steps; Type: ACL; Schema: public; Owner: -
--

GRANT UPDATE(onboarding_completed_steps) ON TABLE public.user_settings TO authenticated;

--
-- Name: COLUMN user_settings.onboarding_completed_at; Type: ACL; Schema: public; Owner: -
--

GRANT UPDATE(onboarding_completed_at) ON TABLE public.user_settings TO authenticated;

--
-- Name: COLUMN user_settings.seen_hints; Type: ACL; Schema: public; Owner: -
--

GRANT UPDATE(seen_hints) ON TABLE public.user_settings TO authenticated;

--
-- Name: COLUMN user_settings.timezone; Type: ACL; Schema: public; Owner: -
--

GRANT UPDATE(timezone) ON TABLE public.user_settings TO authenticated;

--
-- Name: COLUMN user_settings.default_visibility; Type: ACL; Schema: public; Owner: -
--

GRANT UPDATE(default_visibility) ON TABLE public.user_settings TO authenticated;

--
-- Name: COLUMN user_settings.share_wish_by_default; Type: ACL; Schema: public; Owner: -
--

GRANT UPDATE(share_wish_by_default) ON TABLE public.user_settings TO authenticated;

--
-- Name: COLUMN user_settings.notify; Type: ACL; Schema: public; Owner: -
--

GRANT UPDATE(notify) ON TABLE public.user_settings TO authenticated;

--
-- Name: COLUMN user_settings.feed_order; Type: ACL; Schema: public; Owner: -
--

GRANT UPDATE(feed_order) ON TABLE public.user_settings TO authenticated;

--
-- Name: COLUMN user_settings.suggest_me; Type: ACL; Schema: public; Owner: -
--

GRANT UPDATE(suggest_me) ON TABLE public.user_settings TO authenticated;

--
-- Name: COLUMN user_settings.show_suggestions; Type: ACL; Schema: public; Owner: -
--

GRANT UPDATE(show_suggestions) ON TABLE public.user_settings TO authenticated;

--
-- Name: TABLE wish_collection_items; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT ON TABLE public.wish_collection_items TO authenticated;

--
-- Name: DEFAULT PRIVILEGES FOR SEQUENCES; Type: DEFAULT ACL; Schema: public; Owner: -
--

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO postgres;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO anon;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO service_role;

--
-- Name: DEFAULT PRIVILEGES FOR SEQUENCES; Type: DEFAULT ACL; Schema: public; Owner: -
--

ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON SEQUENCES TO postgres;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON SEQUENCES TO anon;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON SEQUENCES TO authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON SEQUENCES TO service_role;

--
-- Name: DEFAULT PRIVILEGES FOR FUNCTIONS; Type: DEFAULT ACL; Schema: public; Owner: -
--

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON FUNCTIONS TO postgres;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON FUNCTIONS TO service_role;

--
-- Name: DEFAULT PRIVILEGES FOR FUNCTIONS; Type: DEFAULT ACL; Schema: public; Owner: -
--

ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON FUNCTIONS TO postgres;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON FUNCTIONS TO authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON FUNCTIONS TO service_role;

--
-- Name: DEFAULT PRIVILEGES FOR TABLES; Type: DEFAULT ACL; Schema: public; Owner: -
--

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO postgres;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO service_role;

--
-- Name: DEFAULT PRIVILEGES FOR TABLES; Type: DEFAULT ACL; Schema: public; Owner: -
--

ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON TABLES TO postgres;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON TABLES TO anon;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON TABLES TO authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON TABLES TO service_role;

--
-- PostgreSQL database dump complete
--

--
-- 其他 schema 上的政策
--

CREATE POLICY "公開頁的預覽圖：只能上傳到自己的前綴" ON storage.objects AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (((bucket_id = 'share-previews'::text) AND private.can_upload_share_preview(name)));
CREATE POLICY "回報截圖：只能上傳到自己的前綴" ON storage.objects AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (((bucket_id = 'feedback'::text) AND private.can_upload_feedback(name)));
CREATE POLICY "照片：依路徑上傳" ON storage.objects AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (((bucket_id = 'photos'::text) AND private.can_access_photo_path(name, true)));
CREATE POLICY "照片：依路徑刪除" ON storage.objects AS PERMISSIVE FOR DELETE TO authenticated
  USING (((bucket_id = 'photos'::text) AND private.can_access_photo_path(name, true)));
CREATE POLICY "照片：依路徑覆寫" ON storage.objects AS PERMISSIVE FOR UPDATE TO authenticated
  USING (((bucket_id = 'photos'::text) AND private.can_access_photo_path(name, true)))
  WITH CHECK (((bucket_id = 'photos'::text) AND private.can_access_photo_path(name, true)));
CREATE POLICY "照片：依路徑讀" ON storage.objects AS PERMISSIVE FOR SELECT TO authenticated
  USING (((bucket_id = 'photos'::text) AND private.can_access_photo_path(name, false)));

--
-- Realtime 的資料表
--

ALTER PUBLICATION supabase_realtime ADD TABLE public.notifications;
