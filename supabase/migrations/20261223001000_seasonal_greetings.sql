-- 時節卡短文開頭的問候語（02 G〈時節卡〉、03〈寫每月的時節卡〉）：每個月固定一句，寫在字典的 greetings，
-- 存草稿時由資料庫接在短文最前面；AI 版本與程式版本都一樣。

---------------------------------------------------------------------------
-- 1. 字典多一個欄位：12 句，照 1 月到 12 月。不是必填，部署時字典還沒重新匯入的那一刻才不會壞
---------------------------------------------------------------------------
create or replace function private.calendar_valid(p jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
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
$$;

-- 短文多了問候語，上限放寬
alter table public.seasonal_cards drop constraint seasonal_cards_body_check;
alter table public.seasonal_cards add constraint seasonal_cards_body_check
  check (btrim(body) <> '' and char_length(body) <= 200);

---------------------------------------------------------------------------
-- 2. 那個月的問候語；字典沒有就是空字串
---------------------------------------------------------------------------
create function private.seasonal_greeting(p_month integer)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select c.data -> 'greetings' ->> (p_month - 1) from public.dict_calendar c), '');
$$;
revoke execute on function private.seasonal_greeting(integer) from public, anon, authenticated, service_role;

---------------------------------------------------------------------------
-- 3. 給 AI 的資料帶問候語（接著寫、不重複）
---------------------------------------------------------------------------
create or replace function public.seasonal_draft_context(p_job uuid)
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

---------------------------------------------------------------------------
-- 4. 程式版本、存草稿：短文前面接問候語
---------------------------------------------------------------------------
create or replace function private.seasonal_template(p_year integer, p_month integer, out title text, out body text)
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
  body := private.seasonal_greeting(p_month) || left(body, 150);
end;
$$;

create or replace function public.complete_seasonal_draft(p_job uuid, p_title text default null, p_body text default null)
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
