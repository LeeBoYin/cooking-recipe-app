-- 1-13 背景整理（organize_cook；03〈整理一筆紀錄〉、16 第三節〈AI 與背景工作〉）：
-- 排隊點接上 background_jobs、organize_cook_context（給 background-jobs 讀資料）、complete_organize_cook（寫回結果）。
-- 這兩個函式只給 service_role；寫入全部在函式裡，App 對 cook_diffs 仍然只能讀。

---------------------------------------------------------------------------
-- 1. 排隊點
---------------------------------------------------------------------------

-- 發佈時排（p_delay = 0）、發佈後補寫文字時排（5 分鐘）。同一筆紀錄排隊中只有一個任務；
-- 還在排隊的再排一次時，把時間往後推（連續改好幾次只算一次）；已經在執行的不動，
-- 執行完寫回時發現文字又改過，complete_organize_cook 會把它放回佇列。
-- 停用或被暫停 AI 的帳號不排（紀錄照常發佈）；AI 總開關關著時照排，等開了再補上。
-- 每人每小時排太多個（app_config.ai_protection.perHour）時，延到下一個整點，不丟掉。
create or replace function private.enqueue_organize_cook(p_cook_id uuid, p_delay interval)
returns void
language plpgsql
security definer
set search_path = ''
as $$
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

-- 領任務時一併回傳 payload（organize_cook 的 cook_id 在裡面）
create or replace function public.claim_background_jobs(p_kind text, p_limit integer default 20)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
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

---------------------------------------------------------------------------
-- 2. 讀：organize_cook_context
---------------------------------------------------------------------------

-- 整份文字的指紋：complete_organize_cook 用它判斷「讀取之後文字有沒有又改過」
create function private.cook_text_hash(p_title text, p_body text)
returns text
language sql
immutable
set search_path = ''
as $$
  select md5(coalesce(p_title, '') || chr(1) || coalesce(p_body, ''));
$$;

-- 讀執行中的任務對應的紀錄（03〈送什麼〉）：這一筆的菜名與文字（心得截 3,000 字）、祖先的標題、
-- 比較的對象（階段一只有「同一個版本目前標星的那一筆」，截 2,000 字、排除刪除與看不到的）、
-- 一道菜的候選（版本已經有 dish_id 就不送；菜名對字典名稱與別名的相似度，最多 10 道）、
-- 食材／手法／廚具的候選（名稱或別名出現在所有文字裡的，合計最多 60 個，名稱長的先）。
-- 不送照片、日期、名字、使用者 ID。紀錄已刪除或變回草稿回 { "empty": true }（任務直接完成）。
-- 候選的 terms 是正規化後的名稱與別名，給程式再檢查「改動在文字裡找得到根據」用，不送給 AI。
create function public.organize_cook_context(p_job uuid)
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

  v_all := private.normalize_term(
    v_cook.title || ' ' || coalesce(v_cook.body, '') || ' '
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
    'cook', jsonb_build_object('title', v_cook.title, 'body', left(coalesce(v_cook.body, ''), 3000)),
    'ancestors', v_ancestors,
    'compare', v_compare,
    'compare_ids', v_compare_ids,
    'has_dish', v_version.dish_id is not null,
    'dishes', v_dishes,
    'ingredients', v_dict -> 'ingredients',
    'techniques', v_dict -> 'techniques',
    'equipment', v_dict -> 'equipment');
end;
$$;

---------------------------------------------------------------------------
-- 3. 寫：complete_organize_cook
---------------------------------------------------------------------------

-- p_result（程式檢查過的結果）：
--   { text_hash, compared_to_cook_ids, changes: [Change], ai_distance, model, dish_id（可省略；null 是 AI 認不出來） }
-- p_result 是 null：沒有東西要寫（紀錄已刪除、變回草稿、帳號被停用或暫停 AI），任務直接完成。
-- 回傳：done（寫好了）、skipped（沒有東西要寫）、requeued（讀取之後文字又改過，不寫，5 分鐘後再整理）。
-- 版本的 dish_id 還是空的才寫（dish_matched_by = 'ai'），同一組另開的版本一起寫；作者或後台改過的不覆蓋。
-- AI 認不出來（dish_id 為 null）時階段一不另外記：階段二的 unmatched_dish_names 每日從沒有 dish_id 的版本匯總。
create function public.complete_organize_cook(p_job uuid, p_result jsonb default null)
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
    if v_version.dish_id is null then
      v_root := coalesce(v_version.branched_from_version_id, v_version.id);
      update public.versions v set dish_id = v_dish, dish_matched_by = 'ai'
        where v.dish_id is null and (v.id = v_root or v.branched_from_version_id = v_root);
    end if;
  end if;

  update public.background_jobs set status = 'done', last_error = null, locked_at = null where id = p_job;
  return 'done';
end;
$$;

revoke execute on function private.cook_text_hash(text, text) from public, anon, authenticated, service_role;
revoke execute on function public.organize_cook_context(uuid), public.complete_organize_cook(uuid, jsonb)
  from public, anon, authenticated;
grant execute on function public.organize_cook_context(uuid), public.complete_organize_cook(uuid, jsonb) to service_role;
