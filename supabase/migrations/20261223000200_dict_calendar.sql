-- 台灣的日曆（05 TaiwanCalendar、07 第四節、16 第三節〈字典〉）：節氣與節日的說明與應景菜、當季食材。
-- 時節卡的內頁直接讀；內容跟著其他字典一起匯入。

create function private.calendar_valid(p jsonb)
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

revoke execute on function private.calendar_valid(jsonb) from public, anon, authenticated;

create table public.dict_calendar (
  id boolean primary key default true check (id), -- 只有一列
  data jsonb not null check (private.calendar_valid(data))
);

alter table public.dict_calendar enable row level security;
revoke all on public.dict_calendar from anon, authenticated;
grant select on public.dict_calendar to authenticated;
create policy "已登入的人可以讀" on public.dict_calendar for select to authenticated using (true);

-- 格式由資料表的 check 擋；這裡檢查參照與缺漏。要在食材與一道菜匯入之後呼叫。
create function private.import_calendar(p_calendar jsonb)
returns void
language plpgsql
set search_path = ''
as $$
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

revoke execute on function private.import_calendar(jsonb) from public, anon, authenticated, service_role;

-- 匯入字典的外層：多匯入日曆。沒帶 calendar 時不動原本的內容。
create or replace function private.import_dictionaries(p_data jsonb)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_version text;
begin
  v_version := private.import_dictionaries_core(p_data);
  if p_data ? 'calendar' then
    perform private.import_calendar(p_data -> 'calendar');
  end if;
  perform private.rematch_dishes();
  return v_version;
end;
$$;
