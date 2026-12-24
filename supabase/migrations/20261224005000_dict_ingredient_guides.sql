-- 當季食材的介紹（05 IngredientGuide、07 第四節〈食材的介紹〉、16 第三節〈字典〉）。
-- 時節卡的抽屜直接讀，一樣食材一列；內容跟著其他字典一起匯入。
-- references 只留在字典檔給人查證，不匯入。字數在單元測試檢查。

create function private.ingredient_guide_valid(p jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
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
$$;

revoke execute on function private.ingredient_guide_valid(jsonb) from public, anon, authenticated;

create table public.dict_ingredient_guides (
  name text primary key,
  data jsonb not null check (private.ingredient_guide_valid(data)),
  check (data ->> 'name' = name),
  check (coalesce(data #>> '{photos,0,kind}', 'market') = 'market') -- 有照片時，第一張一定是市場的樣子
);

alter table public.dict_ingredient_guides enable row level security;
revoke all on public.dict_ingredient_guides from anon, authenticated;
grant select on public.dict_ingredient_guides to authenticated;
create policy "已登入的人可以讀" on public.dict_ingredient_guides for select to authenticated using (true);

-- 整批取代：字典檔裡沒有的刪掉。要在日曆匯入之後呼叫（介紹要對得到當季食材）。
create function private.import_ingredient_guides(p_guides jsonb)
returns void
language plpgsql
set search_path = ''
as $$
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

revoke execute on function private.import_ingredient_guides(jsonb) from public, anon, authenticated, service_role;

-- 匯入字典的外層：多匯入食材的介紹。沒帶 ingredientGuides 時不動原本的內容。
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
  if p_data ? 'ingredientGuides' then
    perform private.import_ingredient_guides(p_data -> 'ingredientGuides');
  end if;
  perform private.rematch_dishes();
  return v_version;
end;
$$;
