-- 2-133（二）每月檢討字典（02 N〈字典審查〉；03〈每月檢討字典〉；05 DishNameSuggestion；16 第五、九節）。
-- 和前一版 App、舊版 Edge Function 相容：只加一張表、幾支函式與一種背景任務；清單的回傳多一個 suggestion。

---------------------------------------------------------------------------
-- 1. 背景任務多一種 dish_review
---------------------------------------------------------------------------
alter table public.background_jobs drop constraint background_jobs_kind_check;
alter table public.background_jobs add constraint background_jobs_kind_check
  check (kind in ('organize_cook', 'compare_versions', 'storage_cleanup', 'push', 'seasonal_calendar', 'seasonal_draft', 'dish_review'));

---------------------------------------------------------------------------
-- 2. 一道菜的候選：從 organize_cook_context 抽出來，兩個任務用同一套挑法
---------------------------------------------------------------------------
-- 依序：結尾對到的那一道（p_first 沒給就自己算）、菜名裡出現的其他字典菜（比對詞長的先）、剩下的照相似度補
create function private.dish_candidates(p_title text, p_first text default null, p_limit integer default 10)
returns table (id text, name text, ord bigint)
language plpgsql
stable
set search_path = ''
as $$
declare
  v_q text := private.normalize_term(btrim(p_title));
  v_clean text := private.clean_dish_title(p_title);
  v_first text := coalesce(p_first, private.match_dish_suffix(p_title));
begin
  return query
  select s.id, s.name, row_number() over (order by s.tier, s.score desc, s.id)
  from (
    select d.id, d.name,
      case when d.id = v_first then 1 when t.len is not null then 2 else 3 end as tier,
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
  limit p_limit;
end;
$$;
revoke execute on function private.dish_candidates(text, text, integer) from public, anon, authenticated, service_role;

-- 只把挑候選那一段換成上面的函式，其他一樣
create or replace function public.organize_cook_context(p_job uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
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
  v_dict jsonb;
  v_need_dish boolean;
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
    select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name) order by d.ord), '[]') into v_dishes
      from private.dish_candidates(v_cook.title, case when v_version.dish_matched_by = 'suffix' then v_version.dish_id end) d;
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
$$;

---------------------------------------------------------------------------
-- 3. 每月檢討的建議：一個菜名一筆，菜名不在匯總裡（字典補了、紀錄刪了）就跟著刪
---------------------------------------------------------------------------
-- 分開存，每天的匯總才不會蓋掉。issue 是程式檢查沒過的原因（建議照樣留著給管理員判斷）：
-- invalid 沒給出可用的答案、taken 說法已經是 issue_dish_id 的、conflict 同一批裡指到兩道菜、broad 可能太寬
create table private.dish_name_suggestions (
  name_key text primary key references public.unmatched_dish_names (name_key) on delete cascade,
  kind text not null check (kind in ('alias', 'new_dish', 'too_broad', 'not_dish')),
  dish_id text references public.dishes (id),
  new_name text check (char_length(new_name) between 1 and 10),
  reason text not null check (char_length(reason) <= 60),
  issue text check (issue in ('invalid', 'taken', 'conflict', 'broad')),
  issue_dish_id text references public.dishes (id),
  model text not null check (char_length(model) between 1 and 80),
  created_at timestamptz not null default now(),
  check (dish_id is null or kind = 'alias'),
  check (new_name is null or kind = 'new_dish'),
  check (issue is not null or kind <> 'alias' or dish_id is not null),
  check (issue is not null or kind <> 'new_dish' or new_name is not null),
  check ((issue_dish_id is not null) = (issue is not distinct from 'taken'))
);
create index dish_name_suggestions_dish_id_idx on private.dish_name_suggestions (dish_id);
create index dish_name_suggestions_issue_dish_id_idx on private.dish_name_suggestions (issue_dish_id);
alter table private.dish_name_suggestions enable row level security;
revoke all on private.dish_name_suggestions from public, anon, authenticated, service_role;

-- 還算數的建議。字典改了之後過期的不算：建議的那道菜（或說法原本屬於的那道）淘汰了、建議的新菜已經進字典
create function private.live_dish_suggestions()
returns setof private.dish_name_suggestions
language sql
stable
set search_path = ''
as $$
  select s.* from private.dish_name_suggestions s
  where not exists (select 1 from public.dishes d where d.id in (s.dish_id, s.issue_dish_id) and d.deprecated)
    and (s.new_name is null or s.issue is not distinct from 'taken' or private.match_dish(s.new_name) is null)
$$;
revoke execute on function private.live_dish_suggestions() from public, anon, authenticated, service_role;

-- 要檢討的菜名：後台可以列、還沒標過、還沒有算數的建議。名稱只從 reviewable_dish_names 拿，
-- 所以只有一個人寫過的一定是通用菜名，不是原文
create function private.pending_dish_names()
returns table (name_key text, name text)
language sql
stable
set search_path = ''
as $$
  select r.name_key, r.name from private.reviewable_dish_names() r
  where r.review_status = 'new'
    and not exists (select 1 from private.live_dish_suggestions() s where s.name_key = r.name_key)
$$;
revoke execute on function private.pending_dish_names() from public, anon, authenticated, service_role;

---------------------------------------------------------------------------
-- 4. 排任務、讀內容、存建議
---------------------------------------------------------------------------
-- 滿 20 個才排；AI 關閉或預算用完時這個月跳過
create function private.enqueue_dish_review(p_now timestamptz default now()) returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not coalesce((select c.ai_enabled from public.app_config c), false)
     or private.ai_budget_state(p_now) ->> 'state' = 'exhausted'
     or (select count(*) from private.pending_dish_names()) < 20 then
    return;
  end if;
  insert into public.background_jobs (kind, dedupe_key, payload)
    values ('dish_review', to_char(p_now at time zone 'Asia/Taipei', 'YYYY-MM'), '{"batch": 1}')
    on conflict (kind, dedupe_key) where status in ('pending', 'running') do nothing;
end;
$$;
revoke execute on function private.enqueue_dish_review(timestamptz) from public, anon, authenticated, service_role;

-- 要檢討的菜名（最多 100 個，由程式分組、挑出這一批）和各自的候選。dictionary 只給程式檢查用，不送給 AI。
-- 不含人數、時間、是誰寫的
create function public.dish_review_context(p_job uuid) returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.background_jobs j where j.id = p_job and j.kind = 'dish_review' and j.status = 'running') then
    raise exception 'job_not_running' using errcode = 'P0002';
  end if;
  return jsonb_build_object(
    'ai_enabled', (select c.ai_enabled from public.app_config c),
    'names', coalesce((
      select jsonb_agg(jsonb_build_object('key', p.name_key, 'name', p.name, 'candidates', coalesce((
          select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'aliases', to_jsonb(d.aliases[1:5])) order by c.ord)
          from private.dish_candidates(p.name, null, 8) c join public.dishes d on d.id = c.id
        ), '[]'::jsonb)) order by p.name_key)
      from (select n.name_key, n.name from private.pending_dish_names() n order by n.name_key limit 100) p
    ), '[]'::jsonb),
    'dictionary', (
      select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'terms', to_jsonb(d.match_terms)) order by d.id), '[]'::jsonb)
      from public.dishes d where not d.deprecated));
end;
$$;
revoke execute on function public.dish_review_context(uuid) from public, anon, authenticated;
grant execute on function public.dish_review_context(uuid) to service_role;

-- 存一批建議，還有沒檢討的就排下一批（一次檢討最多 10 批）。p_items 是 null＝這次跳過，不排下一批。
-- 回這一批存了幾筆
create function public.complete_dish_review(p_job uuid, p_items jsonb default null, p_model text default null) returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_job public.background_jobs;
  v_count integer := 0;
  v_batch integer;
begin
  select * into v_job from public.background_jobs j
    where j.id = p_job and j.kind = 'dish_review' and j.status = 'running' for update;
  if not found then
    raise exception 'job_not_running' using errcode = 'P0002';
  end if;

  if p_items is not null then
    perform private.assert_json_matches('items', '{
      "type": "array", "maxItems": 20, "items": {
        "type": "object", "additionalProperties": false,
        "required": ["key", "kind", "dish_id", "new_name", "reason", "issue", "issue_dish_id"],
        "properties": {
          "key": { "type": "string" },
          "kind": { "enum": ["alias", "new_dish", "too_broad", "not_dish"] },
          "dish_id": { "type": ["string", "null"] },
          "new_name": { "type": ["string", "null"] },
          "reason": { "type": "string" },
          "issue": { "enum": ["invalid", "taken", "conflict", "broad", null] },
          "issue_dish_id": { "type": ["string", "null"] }
        }
      }
    }', p_items);
    -- 讀取之後紀錄刪了、菜名不在匯總裡的就不存。
    -- 新菜名已經在字典裡（程式該擋下，這裡是最後一道）：記成 taken，不然會一直算成過期、每次重送
    insert into private.dish_name_suggestions as s (name_key, kind, dish_id, new_name, reason, issue, issue_dish_id, model)
      select u.name_key, i.kind, i.dish_id, i.new_name, i.reason,
             case when m.dish_id is not null then 'taken' else i.issue end,
             coalesce(m.dish_id, i.issue_dish_id), p_model
      from jsonb_to_recordset(p_items) as i(key text, kind text, dish_id text, new_name text, reason text, issue text, issue_dish_id text)
      join public.unmatched_dish_names u on u.name_key = i.key
      cross join lateral (select case when i.issue is distinct from 'taken' then private.match_dish(i.new_name) end as dish_id) m
      on conflict (name_key) do update
        set kind = excluded.kind, dish_id = excluded.dish_id, new_name = excluded.new_name, reason = excluded.reason,
            issue = excluded.issue, issue_dish_id = excluded.issue_dish_id, model = excluded.model, created_at = now();
    get diagnostics v_count = row_count;
  end if;

  update public.background_jobs set status = 'done', last_error = null, locked_at = null where id = p_job;

  v_batch := coalesce((v_job.payload ->> 'batch')::integer, 1);
  if v_count > 0 and v_batch < 10 and exists (select 1 from private.pending_dish_names()) then
    insert into public.background_jobs (kind, dedupe_key, payload)
      values ('dish_review', v_job.dedupe_key, jsonb_build_object('batch', v_batch + 1))
      on conflict (kind, dedupe_key) where status in ('pending', 'running') do nothing;
  end if;
  return v_count;
end;
$$;
revoke execute on function public.complete_dish_review(uuid, jsonb, text) from public, anon, authenticated;
grant execute on function public.complete_dish_review(uuid, jsonb, text) to service_role;

---------------------------------------------------------------------------
-- 5. 後台的清單多回建議
---------------------------------------------------------------------------
-- 每一列都有 suggestion，還沒檢討的是 null：有沒有建議和幾個人寫過無關
create or replace function public.admin_list_unmatched_dishes(p_admin uuid, p_status text default 'new') returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.assert_admin(p_admin);
  if p_status not in ('new', 'seen', 'skip', 'all') then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
        'name_key', u.name_key, 'name', u.name, 'review_status', u.review_status,
        'suggestion', case when s.name_key is not null then jsonb_build_object(
          'kind', s.kind, 'dish_id', s.dish_id, 'dish_name', d.name, 'new_name', s.new_name, 'reason', s.reason,
          'issue', s.issue, 'issue_dish_name', x.name) end)
      order by u.user_count desc, u.name_key)
    from private.reviewable_dish_names() u
    left join private.live_dish_suggestions() s on s.name_key = u.name_key
    left join public.dishes d on d.id = s.dish_id
    left join public.dishes x on x.id = s.issue_dish_id
    where p_status = 'all' or u.review_status = p_status
  ), '[]'::jsonb);
end;
$$;

---------------------------------------------------------------------------
-- 6. 排程（UTC）：每月 10 日台灣時間 5:00，在每日匯總之後
---------------------------------------------------------------------------
select cron.schedule('dish-review', '0 21 9 * *', $$select private.enqueue_dish_review()$$);
