-- 2-131 菜名比對補漏洞（16〈菜名的結尾比對〉、complete_organize_cook；03〈程式再檢查一次〉；05 VersionSuggestedName）。
-- 和前一版 App、舊版 Edge Function 相容：不改資料表，現有函式的簽名與 dish_matched_by 的值都不變。
-- 「也想做」「做過」只看 private.match_title_dish（菜名完全相同），不受影響。

---------------------------------------------------------------------------
-- 1. 一段文字的結尾是哪一道菜（原本 match_dish_suffix 的規則，加上英文要從完整的字開始）
---------------------------------------------------------------------------
-- 取最長的比對詞。正式名稱幾個字都算；別名要三個字以上（兩個字的意思太寬）。
-- 淘汰的菜只有指到現行的（replaced_by）才算。term_length 是對到的詞有幾個字；對不到就沒有列
create function private.match_dish_ending(p_text text)
returns table (dish_id text, term_length integer)
language plpgsql
stable
set search_path = ''
as $$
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

---------------------------------------------------------------------------
-- 2. 整個菜名：去掉括號、依符號切段，每段看結尾；只對到一道才算
---------------------------------------------------------------------------
-- 呼叫的人都先試過 match_dish（整個菜名完全相同）。沒有符號的菜名只有一段，結果和只看結尾一樣
create or replace function private.match_dish_suffix(p_title text)
returns text
language plpgsql
stable
set search_path = ''
as $$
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
$$;

revoke execute on function private.match_dish_ending(text) from public, anon, authenticated, service_role;

---------------------------------------------------------------------------
-- 3. 寫回：通用菜名再查一次字典
---------------------------------------------------------------------------
create or replace function public.complete_organize_cook(p_job uuid, p_result jsonb DEFAULT NULL::jsonb) RETURNS text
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

  update public.background_jobs set status = 'done', last_error = null, locked_at = null where id = p_job;
  return 'done';
end;
$$;

---------------------------------------------------------------------------
-- 4. 字典更新後重新比對：已經有通用菜名的一起補
---------------------------------------------------------------------------
create or replace function private.rematch_dishes() RETURNS integer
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

---------------------------------------------------------------------------
-- 5. 沒對到、也沒有通用菜名的舊紀錄重新整理一次
---------------------------------------------------------------------------
-- 一個版本排一筆（第一筆還在的發佈紀錄）。p_before 之後整理過的不再排，正在排隊的也不重複，所以可以重跑：
-- 重跑時帶同一個時間。照 enqueue_organize_cook 的規則：每人每小時的上限、停用 AI 的人不排
create function private.requeue_unmatched_cooks(p_before timestamptz)
returns integer
language plpgsql
set search_path = ''
as $$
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

revoke execute on function private.requeue_unmatched_cooks(timestamptz) from public, anon, authenticated, service_role;

-- 先用新規則補，剩下的才叫 AI
select private.rematch_dishes();
select private.requeue_unmatched_cooks(now());
