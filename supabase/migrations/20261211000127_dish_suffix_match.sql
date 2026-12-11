-- 2-41 菜名更容易對到一道菜（16〈菜名的結尾比對〉、publish_cook、add_wish、organize_cook_context、complete_organize_cook；
-- 03〈送什麼〉〈程式再檢查一次〉；05〈想做的一道菜〉）。
-- 和舊版 App、現有資料相容：只放寬 CHECK、函式簽名不變。現有還空著的 dish_id 由部署時的字典匯入補上
-- （private.import_dictionaries 匯入完會呼叫 rematch_unmatched_versions）。

---------------------------------------------------------------------------
-- 1. dish_matched_by 多一種：suffix（菜名的結尾對到）
---------------------------------------------------------------------------
alter table public.versions drop constraint versions_dish_matched_by_check;
alter table public.versions add constraint versions_dish_matched_by_check
  check (dish_matched_by in ('dictionary', 'suffix', 'ai', 'admin'));

---------------------------------------------------------------------------
-- 2. 結尾比對
---------------------------------------------------------------------------

-- normalize_term 之後再拿掉表情符號與標點（資料庫是 ICU 的語系，中文字、假名、注音都算 alnum）
create function private.clean_dish_title(p_title text)
returns text
language sql
immutable
set search_path = ''
as $$
  select regexp_replace(private.normalize_term(coalesce(p_title, '')), '[^[:alnum:]]', '', 'g');
$$;

-- 菜名的結尾對到哪一道菜：取最長的比對詞。正式名稱幾個字都算；別名要三個字以上（兩個字的意思太寬）。
-- 淘汰的菜只有指到現行的（replaced_by）才算，結果一定是沒淘汰的。對不到回 null
create function private.match_dish_suffix(p_title text)
returns text
language plpgsql
stable
set search_path = ''
as $$
declare
  v_title text := private.clean_dish_title(p_title);
  v_id text;
  v_next text;
  v_hops integer := 0;
begin
  select d.id into v_id
    from generate_series(1, char_length(v_title)) n
    join public.dishes d on d.match_terms @> array[right(v_title, n)]
    where (n >= 3 or private.normalize_term(d.name) = right(v_title, n))
      and (not d.deprecated or d.replaced_by is not null)
    order by n desc, d.deprecated, d.id
    limit 1;
  while v_id is not null and v_hops < 5 loop
    select d.replaced_by into v_next from public.dishes d
      where d.id = v_id and d.deprecated and d.replaced_by is not null;
    exit when v_next is null;
    v_id := v_next;
    v_hops := v_hops + 1;
  end loop;
  return (select d.id from public.dishes d where d.id = v_id and not d.deprecated);
end;
$$;

revoke execute on function private.clean_dish_title(text), private.match_dish_suffix(text)
  from public, anon, authenticated, service_role;

---------------------------------------------------------------------------
-- 3. 從朋友的紀錄收進來的想做，跟著來源版本的一道菜
---------------------------------------------------------------------------
create function private.sync_version_wishes()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.wishes w set dish_id = new.dish_id
    from public.cooks c
    where c.version_id = new.id and w.source_cook_id = c.id and w.dish_id is distinct from new.dish_id;
  return new;
end;
$$;

revoke execute on function private.sync_version_wishes() from public, anon, authenticated, service_role;

create trigger sync_version_wishes after update of dish_id on public.versions
  for each row when (new.dish_id is not null and new.dish_id is distinct from old.dish_id)
  execute function private.sync_version_wishes();

---------------------------------------------------------------------------
-- 4. 字典更新後重新比對：版本（完全相同，再來是結尾）與想做
---------------------------------------------------------------------------
create or replace function private.rematch_unmatched_versions()
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_count integer := 0;
  v_n integer;
begin
  with firsts as (
    select distinct on (v.id) v.id, c.title
    from public.versions v
    join public.cooks c on c.version_id = v.id and c.status = 'published' and c.purged_at is null
    where v.dish_id is null and v.branched_from_version_id is null
    order by v.id, c.published_at, c.id
  ), exact as materialized (
    select f.id, f.title, private.match_dish(f.title) as dish_id from firsts f
  ), matched as (
    select e.id, coalesce(e.dish_id, private.match_dish_suffix(e.title)) as dish_id,
           case when e.dish_id is not null then 'dictionary' else 'suffix' end as matched_by
    from exact e
  )
  update public.versions v set dish_id = m.dish_id, dish_matched_by = m.matched_by
    from matched m
    where v.id = m.id and m.dish_id is not null;
  get diagnostics v_n = row_count;
  v_count := v_count + v_n;

  update public.versions b set dish_id = a.dish_id, dish_matched_by = a.dish_matched_by
    from public.versions a
    where b.branched_from_version_id = a.id and b.dish_id is null and a.dish_id is not null;
  get diagnostics v_n = row_count;
  v_count := v_count + v_n;

  -- 想做：來源版本已經有一道菜的跟著它，其他照自己的菜名
  update public.wishes w set dish_id = v.dish_id
    from public.cooks c
    join public.versions v on v.id = c.version_id
    where w.source_cook_id = c.id and w.dish_id is null and v.dish_id is not null;
  get diagnostics v_n = row_count;
  v_count := v_count + v_n;

  with matched as (
    select w.id, coalesce(private.match_dish(w.title), private.match_dish_suffix(w.title)) as dish_id
    from public.wishes w
    where w.dish_id is null
  )
  update public.wishes w set dish_id = m.dish_id
    from matched m
    where w.id = m.id and m.dish_id is not null;
  get diagnostics v_n = row_count;
  return v_count + v_n;
end;
$$;

---------------------------------------------------------------------------
-- 5. publish_cook：完全相同對不到時用結尾比對
---------------------------------------------------------------------------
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
  v_cont public.cook_sources;
  v_venue uuid;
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

---------------------------------------------------------------------------
-- 6. add_wish：沒有一道菜時照菜名比對
---------------------------------------------------------------------------
create or replace function public.add_wish(
  p_id uuid,
  p_title text,
  p_note text default null,
  p_ancestor_id uuid default null,
  p_dish_id text default null,
  p_source_cook_id uuid default null,
  p_shared boolean default false,
  p_share_text text default null,
  p_source_wish_id uuid default null,
  p_collection_ids uuid[] default null
)
returns public.wishes
language plpgsql
security definer
set search_path = ''
as $$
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

---------------------------------------------------------------------------
-- 7. organize_cook_context：suffix 的版本也送候選
---------------------------------------------------------------------------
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
  v_need_dish boolean;
  v_clean text;
  v_suffix text;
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
    v_q := private.normalize_term(btrim(v_cook.title));
    v_clean := private.clean_dish_title(v_cook.title);
    v_suffix := coalesce(case when v_version.dish_matched_by = 'suffix' then v_version.dish_id end,
                         private.match_dish_suffix(v_cook.title));
    -- 依序：結尾對到的那一道、菜名裡出現的其他字典菜（比對詞長的先）、剩下的照相似度補
    select coalesce(jsonb_agg(jsonb_build_object('id', top.id, 'name', top.name) order by top.tier, top.score desc, top.id), '[]')
      into v_dishes
    from (
      select s.id, s.name, s.tier, s.score
      from (
        select d.id, d.name,
          case when d.id = v_suffix then 1 when t.len is not null then 2 else 3 end as tier,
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
    'has_dish', not v_need_dish,
    'dishes', v_dishes,
    'ingredients', v_dict -> 'ingredients',
    'techniques', v_dict -> 'techniques',
    'equipment', v_dict -> 'equipment');
end;
$function$;

---------------------------------------------------------------------------
-- 8. complete_organize_cook：AI 選了另一道就改掉 suffix
---------------------------------------------------------------------------
create or replace function public.complete_organize_cook(p_job uuid, p_result jsonb default null)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_job public.background_jobs;
  v_cook public.cooks;
  v_version public.versions;
  v_root uuid;
  v_dish text;
  v_ids uuid[];
  v_change jsonb;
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
        "dish_id": { "type": ["string", "null"] }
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

  update public.background_jobs set status = 'done', last_error = null, locked_at = null where id = p_job;
  return 'done';
end;
$$;
