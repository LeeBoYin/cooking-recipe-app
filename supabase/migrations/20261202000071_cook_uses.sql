-- 1-18 用了：一筆紀錄直接用了之前做好的某一批（不分料理和半成品），不進族譜
-- cook_sources 加 kind = 'uses' 與 source_cook_id；規則在 apply_cook_sources（新加的）與 check_cook_uses（整份再檢查）；
-- save_cook、update_cook、publish_cook 呼叫檢查；cook_uses 讀「用了」與「用在」；organize_cook_context 帶「用了」的菜名

alter table public.cook_sources drop constraint cook_sources_kind_check;
alter table public.cook_sources
  add column source_cook_id uuid references public.cooks (id) on delete set null,
  add constraint cook_sources_kind_check check (kind in ('ancestor', 'uses')),
  add constraint cook_sources_shape check (
    (kind = 'ancestor' and ancestor_id is not null and source_cook_id is null)
    or (kind = 'uses' and ancestor_id is null)
  ),
  add constraint cook_sources_not_self check (source_cook_id is distinct from cook_id);

-- 同一筆紀錄不能重複用同一個來源；反向查「用在」
create unique index cook_sources_uses_unique on public.cook_sources (cook_id, source_cook_id)
  where source_cook_id is not null;
create index cook_sources_source_cook on public.cook_sources (source_cook_id) where source_cook_id is not null;

-- 參考了的清單（完整清單）。階段一收 ancestor 與 uses；continue（階段二）、adopt（階段三）到時候再放寬。
-- uses 的來源：沒有在這一筆原本的清單裡的，要是自己已經發佈、沒刪除的紀錄（階段二起：作者看得到的朋友的紀錄）、
-- 不是自己本身、不重複；原本就有的照舊（來源之後被刪掉也留著顯示「已刪除的紀錄」）。
create or replace function private.apply_cook_sources(p_cook_id uuid, p_sources jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid;
  v_ids uuid[];
  v_uses uuid[];
  v_new uuid;
begin
  if exists (select 1 from jsonb_array_elements(p_sources) x where x ->> 'kind' not in ('ancestor', 'uses')) then
    raise exception 'source_kind_not_supported' using errcode = '22023';
  end if;
  select c.user_id into v_user from public.cooks c where c.id = p_cook_id;

  select coalesce(array_agg(distinct (x ->> 'ancestor_id')::uuid), '{}') into v_ids
    from jsonb_array_elements(p_sources) x where x ->> 'kind' = 'ancestor';
  if (select count(*) from public.ancestors a where a.id = any (v_ids)) <> cardinality(v_ids) then
    raise exception 'ancestor_not_found' using errcode = 'P0002';
  end if;

  select coalesce(array_agg((x ->> 'source_cook_id')::uuid), '{}') into v_uses
    from jsonb_array_elements(p_sources) x where x ->> 'kind' = 'uses';
  if exists (select 1 from jsonb_array_elements(p_sources) x where x ->> 'kind' = 'uses' and x ->> 'source_cook_id' is null) then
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
    -- 階段二起改成 private.can_view_cook(v_user, 來源) 且來源已發佈
    if not exists (
      select 1 from public.cooks u
      where u.id = v_new and u.user_id = v_user and u.status = 'published'
        and u.deleted_at is null and u.purged_at is null
    ) then
      raise exception 'source_invalid' using errcode = '23514', detail = 'not_found';
    end if;
  end loop;

  delete from public.cook_sources s
    where s.cook_id = p_cook_id and (
      (s.kind = 'ancestor' and s.ancestor_id <> all (v_ids))
      or (s.kind = 'uses' and (s.source_cook_id is null or s.source_cook_id <> all (v_uses))));
  insert into public.cook_sources (cook_id, kind, ancestor_id)
    select p_cook_id, 'ancestor', a from unnest(v_ids) a
    on conflict (cook_id, ancestor_id) do nothing;
  insert into public.cook_sources (cook_id, kind, source_cook_id)
    select p_cook_id, 'uses', u from unnest(v_uses) u
    on conflict (cook_id, source_cook_id) where source_cook_id is not null do nothing;
end;
$$;

-- 一筆紀錄的「用了」整份檢查：最多 5 個；還活著的來源要是同一個人的（階段二起：作者看得到的）、
-- 不是自己本身、做的日期不晚於這一筆、不繞成環。來源已刪除或墓碑的略過（只顯示「已刪除的紀錄」）
create function private.check_cook_uses(p_cook_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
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
      and (u.id = v_cook.id or u.user_id is distinct from v_cook.user_id)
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

revoke execute on function private.apply_cook_sources(uuid, jsonb), private.check_cook_uses(uuid)
  from public, anon, authenticated, service_role;

create or replace function public.save_cook(
  p_id uuid,
  p_expected_updated_at timestamptz default null,
  p_fields jsonb default '{}',
  p_version jsonb default null,
  p_photos jsonb default null,
  p_sources jsonb default null
)
returns public.cooks
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
  v_cook public.cooks;
  v_found boolean;
  v_version_id uuid;
  v_title text;
  v_default_on date;
  v_default_visibility text;
  v_wish uuid;
begin
  p_fields := coalesce(nullif(p_fields, 'null'::jsonb), '{}');
  p_version := nullif(p_version, 'null'::jsonb);
  p_photos := nullif(p_photos, 'null'::jsonb);
  p_sources := nullif(p_sources, 'null'::jsonb);

  perform private.assert_json_matches('fields', '{
    "type": "object", "additionalProperties": false,
    "properties": {
      "title": { "type": ["string", "null"] },
      "occasion": { "type": ["string", "null"] },
      "body": { "type": ["string", "null"] },
      "cooked_on": { "type": "string", "pattern": "^[0-9]{4}-[0-9]{2}-[0-9]{2}$" },
      "visibility": { "enum": ["friends", "private"] },
      "distance": { "enum": ["same", "tweak", "major", "remix", null] },
      "wish_id": { "type": ["string", "null"] }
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

  -- 從哪一筆想做開始的：帶 null 是清掉，沒帶是不動
  v_wish := nullif(p_fields ->> 'wish_id', '')::uuid;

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
    insert into public.cooks (id, user_id, version_id, title, occasion, body, cooked_on, visibility, distance, wish_id)
      values (
        p_id, v_user, v_version_id, coalesce(v_title, ''),
        private.clean_occasion(p_fields ->> 'occasion'),
        nullif(btrim(p_fields ->> 'body'), ''),
        coalesce((p_fields ->> 'cooked_on')::date, v_default_on, (now() at time zone 'Asia/Taipei')::date),
        coalesce(p_fields ->> 'visibility', v_default_visibility, 'friends'),
        p_fields ->> 'distance',
        v_wish
      );
  else
    update public.cooks c set
      version_id = v_version_id,
      title = v_title,
      occasion = case when p_fields ? 'occasion' then private.clean_occasion(p_fields ->> 'occasion') else c.occasion end,
      body = case when p_fields ? 'body' then nullif(btrim(p_fields ->> 'body'), '') else c.body end,
      cooked_on = coalesce((p_fields ->> 'cooked_on')::date, c.cooked_on),
      visibility = coalesce(p_fields ->> 'visibility', c.visibility),
      distance = case when p_fields ? 'distance' then p_fields ->> 'distance' else c.distance end,
      wish_id = case when p_fields ? 'wish_id' then v_wish else c.wish_id end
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

  -- 草稿換了版本：原本空的新版本一起刪
  if v_found and v_cook.version_id is not null and v_cook.version_id is distinct from v_version_id then
    perform private.drop_version_if_empty(v_cook.version_id);
  end if;

  select * into v_cook from public.cooks c where c.id = p_id;
  return v_cook;
end;
$$;

create or replace function public.update_cook(
  p_id uuid,
  p_expected_updated_at timestamptz,
  p_fields jsonb default '{}',
  p_sources jsonb default null
)
returns public.cooks
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
  v_cook public.cooks;
  v_title text;
  v_body text;
  v_occasion text;
  v_text_changed boolean;
begin
  p_fields := coalesce(nullif(p_fields, 'null'::jsonb), '{}');
  p_sources := nullif(p_sources, 'null'::jsonb);
  perform private.assert_json_matches('fields', '{
    "type": "object", "additionalProperties": false,
    "properties": {
      "title": { "type": "string" },
      "occasion": { "type": ["string", "null"] },
      "body": { "type": ["string", "null"] },
      "cooked_on": { "type": "string", "pattern": "^[0-9]{4}-[0-9]{2}-[0-9]{2}$" },
      "visibility": { "enum": ["friends", "private"] },
      "distance": { "enum": ["same", "tweak", "major", "remix", null] }
    }
  }', p_fields);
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
  v_occasion := case when p_fields ? 'occasion' then private.clean_occasion(p_fields ->> 'occasion') else v_cook.occasion end;
  v_text_changed := v_title is distinct from v_cook.title or v_body is distinct from v_cook.body
    or v_occasion is distinct from v_cook.occasion;

  update public.cooks c set
    title = v_title,
    occasion = v_occasion,
    body = v_body,
    cooked_on = coalesce((p_fields ->> 'cooked_on')::date, c.cooked_on),
    visibility = coalesce(p_fields ->> 'visibility', c.visibility),
    distance = case when p_fields ? 'distance' then p_fields ->> 'distance' else c.distance end,
    edited_at = case when v_text_changed then now() else c.edited_at end
  where c.id = p_id;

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
$$;

create or replace function public.organize_cook_context(p_job uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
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
  v_q text;
  v_dict jsonb;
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
    v_cook.title || ' ' || coalesce(v_cook.occasion, '') || ' ' || coalesce(v_cook.body, '') || ' '
    || coalesce((select string_agg(e ->> 'title' || ' ' || (e ->> 'body'), ' ') from jsonb_array_elements(v_compare) e), '') || ' '
    || coalesce((select string_agg(e #>> '{}', ' ') from jsonb_array_elements(v_ancestors) e), ''));

  -- 一道菜的候選
  if v_version.dish_id is null then
    v_q := private.normalize_term(btrim(v_cook.title));
    select coalesce(jsonb_agg(jsonb_build_object('id', top.id, 'name', top.name) order by top.score desc, top.id), '[]') into v_dishes
    from (
      select s.id, s.name, s.score
      from (
        select d.id, d.name,
          greatest(
            extensions.similarity(private.dish_trgm_text(d.match_terms), v_q),
            extensions.word_similarity(v_q, private.dish_trgm_text(d.match_terms)),
            case when exists (
              select 1 from unnest(d.match_terms) m
              where char_length(m) >= 2 and v_q <> '' and (position(m in v_q) > 0 or position(v_q in m) > 0)
            ) then 1.0 else 0.0 end
          ) as score
        from public.dishes d
        where not d.deprecated
      ) s
      where s.score >= 0.2
      order by s.score desc, s.id
      limit 10
    ) top;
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
    'cook', jsonb_build_object('title', v_cook.title, 'occasion', v_cook.occasion, 'body', left(coalesce(v_cook.body, ''), 3000)),
    'ancestors', v_ancestors,
    'uses', v_uses,
    'compare', v_compare,
    'compare_ids', v_compare_ids,
    'has_dish', v_version.dish_id is not null,
    'dishes', v_dishes,
    'ingredients', v_dict -> 'ingredients',
    'techniques', v_dict -> 'techniques',
    'equipment', v_dict -> 'equipment');
end;
$$;

create or replace function public.publish_cook(
  p_id uuid,
  p_expected_updated_at timestamptz default null
)
returns public.cooks
language plpgsql
security definer
set search_path = ''
as $$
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
begin
  select * into v_cook from public.cooks c where c.id = p_id and c.user_id = v_user for update;
  if not found then
    raise exception 'cook_not_found' using errcode = 'P0002';
  end if;
  if v_cook.status = 'published' then
    return v_cook;
  end if;
  if p_expected_updated_at is not null and v_cook.updated_at <> p_expected_updated_at then
    raise exception 'cook_conflict' using errcode = 'P0001';
  end if;

  select count(*) into v_photos from public.photos p where p.owner_type = 'cook' and p.owner_id = p_id;
  select c.max_photos_per_cook into v_max from public.app_config c;
  if btrim(v_cook.title) = '' then v_missing := array_append(v_missing, 'title'); end if;
  if v_cook.version_id is null then v_missing := array_append(v_missing, 'version'); end if;
  if v_photos < 1 or v_photos > v_max then v_missing := array_append(v_missing, 'photos'); end if;
  if cardinality(v_missing) > 0 then
    raise exception 'cook_incomplete' using errcode = '23514', detail = array_to_string(v_missing, ',');
  end if;

  select * into v_version from public.versions v where v.id = v_cook.version_id for update;
  v_first := not exists (
    select 1 from public.cooks c where c.version_id = v_cook.version_id and c.status = 'published' and c.id <> p_id
  );

  if v_first then
    if v_version.dish_id is not null then
      v_dish := v_version.dish_id;
      v_matched_by := v_version.dish_matched_by;
    elsif v_version.branched_from_version_id is not null then
      select * into v_base from public.versions b where b.id = v_version.branched_from_version_id;
      v_dish := v_base.dish_id;
      v_matched_by := v_base.dish_matched_by;
    else
      v_dish := private.match_dish(v_cook.title);
      v_matched_by := case when v_dish is not null then 'dictionary' end;
    end if;
    update public.versions v set
      dish_id = v_dish,
      dish_matched_by = v_matched_by,
      venue_user_id = coalesce(v.venue_user_id, v_user)
    where v.id = v_version.id;
  end if;

  -- 「用了」：草稿放著的時候來源被刪掉的拿掉，剩下的整份再檢查一次
  delete from public.cook_sources s
    where s.cook_id = p_id and s.kind = 'uses'
      and not exists (
        select 1 from public.cooks u
        where u.id = s.source_cook_id and u.status = 'published' and u.deleted_at is null and u.purged_at is null);
  perform private.check_cook_uses(p_id);

  update public.cooks c set status = 'published', published_at = now() where c.id = p_id;

  if v_cook.wish_id is not null then
    update public.wishes w set cooked_cook_id = p_id
      where w.id = v_cook.wish_id and w.user_id = v_user and w.deleted_at is null;
  end if;

  perform private.enqueue_organize_cook(p_id, interval '0');

  select * into v_cook from public.cooks c where c.id = p_id;
  return v_cook;
end;
$$;

-- 一筆紀錄的「用了」（direction = 'uses'）與反向的「用在」（'used_in'，只列看得到的，最多 100 筆）。
-- 來源已刪除或墓碑、或來源列已經沒有指向（is_deleted）時不給菜名；看不到來源的不列
create function public.cook_uses(p_cook_id uuid)
returns table (
  direction text,
  source_id uuid,
  cook_id uuid,
  title text,
  occasion text,
  cooked_on date,
  thumb_path text,
  is_deleted boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select r.direction, r.source_id, r.cook_id, r.title, r.occasion, r.cooked_on, r.thumb_path, r.is_deleted from (
    select 'uses'::text as direction, s.id as source_id, u.id as cook_id,
           case when d.dead then null else u.title end as title,
           case when d.dead then null else u.occasion end as occasion,
           case when d.dead then null else u.cooked_on end as cooked_on,
           ph.thumb_path, d.dead as is_deleted,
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
      select 'used_in'::text, s.id, c.id, c.title, c.occasion, c.cooked_on, ph.thumb_path, false,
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

revoke execute on function public.cook_uses(uuid) from public, anon, service_role;
grant execute on function public.cook_uses(uuid) to authenticated;
