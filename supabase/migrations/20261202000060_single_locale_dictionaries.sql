-- 只做台灣繁中、一份台灣的字典（05 設計備註、07、16 第三節〈字典〉）：
-- 拿掉語言與單位的設定；食材、手法、廚具字典的名稱改成一般字串、只留整理差異用得到的欄位；
-- 一道菜改匯入 dishes。字典表整張重建，內容由部署時緊接著的匯入補回。

---------------------------------------------------------------------------
-- 1. 使用者設定：不存語言與單位
---------------------------------------------------------------------------

alter table public.user_settings
  drop column locale,
  drop column temperature_unit,
  drop column measure_unit;

---------------------------------------------------------------------------
-- 2. 比對用的函式
---------------------------------------------------------------------------

-- 菜名與字典詞彙的比對鍵：全形轉半形、去空白、英文轉小寫。
-- packages/core 的 normalizeTerm 是同一套規則，兩邊要一起改。
create function private.normalize_term(value text)
returns text
language sql
immutable
set search_path = ''
as $$
  select lower(regexp_replace(normalize(value, NFKC), '\s+', '', 'g'));
$$;

-- 名稱與別名正規化、去重複
create function private.match_terms(p_name text, p_aliases text[])
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array(
    select distinct private.normalize_term(t)
    from unnest(array[p_name] || p_aliases) t
    order by 1
  );
$$;

---------------------------------------------------------------------------
-- 3. 字典表
---------------------------------------------------------------------------

drop table
  public.dict_base_dishes,
  public.dict_equipment_types,
  public.dict_techniques,
  public.dict_ingredients;

drop function private.is_localized_text(jsonb);
drop function private.is_localized_terms(jsonb);

create table public.dict_ingredients (
  id text primary key check (private.is_dict_id(id)),
  name text not null check (btrim(name) <> ''),
  aliases text[] not null default '{}' check ('' <> all (aliases)),
  family text not null check (private.is_dict_id(family)),
  category text not null check (category in (
    'vegetable', 'fruit', 'mushroom', 'meat', 'poultry', 'seafood', 'egg', 'dairy', 'tofu-bean',
    'grain', 'noodle', 'seasoning', 'sauce', 'spice', 'herb', 'oil', 'nut-seed', 'dried-goods', 'processed', 'beverage', 'other'
  )),
  season_months smallint[] not null default '{}'
    check (season_months <@ array[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]::smallint[]),
  deprecated boolean not null default false,
  replaced_by text references public.dict_ingredients (id) deferrable initially deferred
);

create table public.dict_techniques (
  id text primary key check (private.is_dict_id(id)),
  name text not null check (btrim(name) <> ''),
  aliases text[] not null default '{}' check ('' <> all (aliases)),
  technique_group text not null check (technique_group in ('heat', 'no-heat', 'time-temp')),
  deprecated boolean not null default false,
  replaced_by text references public.dict_techniques (id) deferrable initially deferred
);

create table public.dict_equipment_types (
  id text primary key check (private.is_dict_id(id)),
  name text not null check (btrim(name) <> ''),
  aliases text[] not null default '{}' check ('' <> all (aliases)),
  category text not null check (category in (
    'heat-source', 'cookware', 'appliance', 'blending', 'knife-prep', 'special', 'measuring', 'baking'
  )),
  deprecated boolean not null default false,
  replaced_by text references public.dict_equipment_types (id) deferrable initially deferred
);

-- 一道菜：字典的菜由匯入寫；新長出來的菜（階段三）和字典的放在同一張表，所以不能整批取代
create table public.dishes (
  id text primary key check (private.is_dict_id(id)),
  origin text not null check (origin in ('dictionary', 'emerged')),
  name text not null check (btrim(name) <> ''),
  aliases text[] not null default '{}' check ('' <> all (aliases)),
  relative_ids text[] not null default '{}',
  season_months smallint[] not null default '{}'
    check (season_months <@ array[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]::smallint[]),
  match_terms text[] not null,
  deprecated boolean not null default false,
  replaced_by text references public.dishes (id) deferrable initially deferred
);

create index dishes_match_terms on public.dishes using gin (match_terms);

-- 權限：所有已登入的人可以讀，沒有人能從 App 寫
alter table public.dict_ingredients enable row level security;
alter table public.dict_techniques enable row level security;
alter table public.dict_equipment_types enable row level security;
alter table public.dishes enable row level security;

revoke all on public.dict_ingredients, public.dict_techniques, public.dict_equipment_types, public.dishes
  from anon, authenticated;
grant select on public.dict_ingredients, public.dict_techniques, public.dict_equipment_types, public.dishes
  to authenticated;

create policy "已登入的人可以讀" on public.dict_ingredients for select to authenticated using (true);
create policy "已登入的人可以讀" on public.dict_techniques for select to authenticated using (true);
create policy "已登入的人可以讀" on public.dict_equipment_types for select to authenticated using (true);
create policy "已登入的人可以讀" on public.dishes for select to authenticated using (true);

---------------------------------------------------------------------------
-- 4. 匯入：一次交易裡整批更新，全部成功或全部不做
---------------------------------------------------------------------------
-- p_data 的格式和字典檔相同（camelCase）：
--   { "version": "…", "ingredients": [...], "techniques": [...], "equipmentTypes": [...], "dishes": [...] }
-- 規則：已經在資料庫裡的 ID 不能從字典檔消失（要淘汰就標 deprecated）；參照到的 ID 都要存在；
-- 同一份字典裡，同一個名稱或別名不能出現在兩個沒淘汰的項目；字典的菜不能撞到新長出來的菜。
create or replace function private.import_dictionaries(p_data jsonb)
returns text
language plpgsql
set search_path = ''
as $$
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
