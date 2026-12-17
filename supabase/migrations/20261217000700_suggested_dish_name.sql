-- 2-96 AI 認不出一道菜時的通用菜名（03〈整理一筆紀錄〉、05、16）：只給後台的字典審查分組用。
-- 放在 private 的表、不加在 versions 上：versions 看得到紀錄的朋友都讀得到整列。
-- 和前一版 App、舊版 Edge Function 相容：complete_organize_cook 簽名不變，沒有 suggested_name 照樣接受。

create table private.version_suggested_names (
  version_id uuid primary key references public.versions (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 10)
);
revoke all on private.version_suggested_names from public, anon, authenticated, service_role;

---------------------------------------------------------------------------
-- 寫回：版本還沒有一道菜時記下通用菜名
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

  update public.background_jobs set status = 'done', last_error = null, locked_at = null where id = p_job;
  return 'done';
end;
$$;

---------------------------------------------------------------------------
-- 字典審查：用通用菜名分組，沒有就用原本的菜名（仍然只列兩個人以上寫過的）
---------------------------------------------------------------------------
create or replace function private.refresh_unmatched_dish_names()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  with agg as (
    select lower(btrim(coalesce(s.name, c.title))) as name_key,
           (array_agg(btrim(coalesce(s.name, c.title)) order by c.published_at desc))[1] as name,
           count(distinct c.user_id)::integer as user_count,
           count(*)::integer as cook_count,
           max(c.published_at) as last_seen_at
    from public.cooks c
    join public.versions v on v.id = c.version_id
    left join private.version_suggested_names s on s.version_id = v.id
    where v.dish_id is null and c.status = 'published' and c.deleted_at is null and c.purged_at is null
      and c.user_id is not null and btrim(c.title) <> ''
    group by 1
  ), up as (
    insert into public.unmatched_dish_names as u (name_key, name, user_count, cook_count, last_seen_at)
      select name_key, name, user_count, cook_count, last_seen_at from agg
      on conflict (name_key) do update
        set name = excluded.name, user_count = excluded.user_count, cook_count = excluded.cook_count,
            last_seen_at = excluded.last_seen_at, updated_at = now()
    returning 1
  )
  delete from public.unmatched_dish_names u where not exists (select 1 from agg a where a.name_key = u.name_key);
end;
$$;
