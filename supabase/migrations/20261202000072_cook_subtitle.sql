-- 1-19 cooks.occasion 改名 subtitle（副標題）。長度上限的鍵、清理函式、讀寫函式一併改名；行為不變。

alter table public.cooks rename column occasion to subtitle;

alter table public.app_config drop constraint app_config_text_limits_check;
update public.app_config set text_limits = (text_limits - 'occasion') || jsonb_build_object('subtitle', text_limits -> 'occasion');
alter table public.app_config
  alter column text_limits set default
    '{"title": 40, "subtitle": 20, "body": 3000, "wish_note": 500, "comment": 500, "bio": 100, "version_label": 20, "photo_caption": 20}';
alter table public.app_config
  add constraint app_config_text_limits_check check (extensions.jsonb_matches_schema(
    '{
      "type": "object",
      "required": ["title", "subtitle", "body", "wish_note", "comment", "bio", "version_label", "photo_caption"],
      "additionalProperties": { "type": "integer", "minimum": 1 }
    }',
    text_limits
  ));

alter function private.clean_occasion(text) rename to clean_subtitle;

CREATE OR REPLACE FUNCTION private.cooks_before_write()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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

  return new;
end;
$function$

;

CREATE OR REPLACE FUNCTION public.save_cook(p_id uuid, p_expected_updated_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_fields jsonb DEFAULT '{}'::jsonb, p_version jsonb DEFAULT NULL::jsonb, p_photos jsonb DEFAULT NULL::jsonb, p_sources jsonb DEFAULT NULL::jsonb)
 RETURNS cooks
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
      "subtitle": { "type": ["string", "null"] },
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
    insert into public.cooks (id, user_id, version_id, title, subtitle, body, cooked_on, visibility, distance, wish_id)
      values (
        p_id, v_user, v_version_id, coalesce(v_title, ''),
        private.clean_subtitle(p_fields ->> 'subtitle'),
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
      subtitle = case when p_fields ? 'subtitle' then private.clean_subtitle(p_fields ->> 'subtitle') else c.subtitle end,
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
$function$

;

CREATE OR REPLACE FUNCTION public.update_cook(p_id uuid, p_expected_updated_at timestamp with time zone, p_fields jsonb DEFAULT '{}'::jsonb, p_sources jsonb DEFAULT NULL::jsonb)
 RETURNS cooks
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$

;

CREATE OR REPLACE FUNCTION public.organize_cook_context(p_job uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    v_cook.title || ' ' || coalesce(v_cook.subtitle, '') || ' ' || coalesce(v_cook.body, '') || ' '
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
    'cook', jsonb_build_object('title', v_cook.title, 'subtitle', v_cook.subtitle, 'body', left(coalesce(v_cook.body, ''), 3000)),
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
$function$

;

CREATE OR REPLACE FUNCTION private.purge_deleted_cooks()
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
$function$

;

drop function public.version_history(uuid);
CREATE FUNCTION public.version_history(p_version uuid)
 RETURNS TABLE(cook_id uuid, title text, subtitle text, body text, cooked_on date, distance text, visibility text, published_at timestamp with time zone, edited_at timestamp with time zone, is_starred boolean, photo_count integer, cover_photo_id uuid, cover_thumb_path text, cover_feed_path text, sources jsonb, diff jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$

;
revoke execute on function public.version_history(uuid) from public, anon, service_role;
grant execute on function public.version_history(uuid) to authenticated;

drop function public.cook_uses(uuid);
CREATE FUNCTION public.cook_uses(p_cook_id uuid)
 RETURNS TABLE(direction text, source_id uuid, cook_id uuid, title text, subtitle text, cooked_on date, thumb_path text, is_deleted boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select r.direction, r.source_id, r.cook_id, r.title, r.subtitle, r.cooked_on, r.thumb_path, r.is_deleted from (
    select 'uses'::text as direction, s.id as source_id, u.id as cook_id,
           case when d.dead then null else u.title end as title,
           case when d.dead then null else u.subtitle end as subtitle,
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
      select 'used_in'::text, s.id, c.id, c.title, c.subtitle, c.cooked_on, ph.thumb_path, false,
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
$function$

;
revoke execute on function public.cook_uses(uuid) from public, anon, service_role;
grant execute on function public.cook_uses(uuid) to authenticated;
