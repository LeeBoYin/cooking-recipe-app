-- 2-132 字典審查看得到更多、改得了（02 N〈字典審查〉；05 VersionDishObjection、UnmatchedDishName；16 admin_*）。
-- 和前一版 App、舊版 Edge Function 相容：只加一張表和幾支函式，現有函式的簽名不變；
-- 清單的回傳拿掉人數與筆數，其他欄位照舊。

---------------------------------------------------------------------------
-- 1. AI 不同意結尾對到的那一道
---------------------------------------------------------------------------
-- 放在 private：versions 看得到紀錄的朋友讀得到整列。dish_id 是 AI 不同意的那一道，
-- 版本後來改對到別道（字典更新、後台修正）時，這一筆就不算數
create table private.version_dish_objections (
  version_id uuid primary key references public.versions (id) on delete cascade,
  dish_id text not null references public.dishes (id),
  name text not null check (char_length(name) between 1 and 10)
);
create index version_dish_objections_dish_id_idx on private.version_dish_objections (dish_id);
alter table private.version_dish_objections enable row level security;
revoke all on private.version_dish_objections from public, anon, authenticated, service_role;

-- 只加「記下不同意的」那一段，其他和 2-131 一樣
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

  -- 結尾對到一道菜，AI 卻沒選它、另外給了通用菜名：記下來給字典審查。這次同意了、或沒給名稱，就拿掉上次的
  select * into v_version from public.versions v where v.id = v_cook.version_id;
  if v_version.dish_matched_by = 'suffix' and p_result ->> 'dish_id' is null and p_result ? 'suggested_name'
     and private.match_dish(p_result ->> 'suggested_name') is distinct from v_version.dish_id then
    insert into private.version_dish_objections as o (version_id, dish_id, name)
      values (v_version.id, v_version.dish_id, p_result ->> 'suggested_name')
      on conflict (version_id) do update set dish_id = excluded.dish_id, name = excluded.name;
  else
    delete from private.version_dish_objections o where o.version_id = v_cook.version_id;
  end if;

  update public.background_jobs set status = 'done', last_error = null, locked_at = null where id = p_job;
  return 'done';
end;
$$;

---------------------------------------------------------------------------
-- 2. 字典裡沒有的菜名：加上沒對到的想做
---------------------------------------------------------------------------
-- 想做的菜名從朋友的紀錄或想做帶過來、沒有改過的不算：那是朋友寫的，不是第二個人寫的。
-- 自己寫的想做沒有 AI 給的通用菜名；有人的紀錄寫了一樣的菜名時，跟著那筆的通用菜名分在同一組
create or replace function private.refresh_unmatched_dish_names() returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  with cook_names as (
    select c.user_id, btrim(c.title) as title, s.name as suggested, c.published_at as at
    from public.cooks c
    join public.versions v on v.id = c.version_id
    left join private.version_suggested_names s on s.version_id = v.id
    where v.dish_id is null and c.status = 'published' and c.deleted_at is null and c.purged_at is null
      and c.user_id is not null and btrim(c.title) <> ''
  ), suggested as (
    select distinct on (lower(n.title)) lower(n.title) as title_key, n.suggested
    from cook_names n where n.suggested is not null
    order by lower(n.title), n.at desc, n.suggested
  ), names as (
    select n.user_id, coalesce(n.suggested, n.title) as name, n.at from cook_names n
    union all
    select w.user_id, coalesce(s.suggested, btrim(w.title)), w.created_at
    from public.wishes w
    left join suggested s on s.title_key = lower(btrim(w.title))
    left join public.cooks sc on sc.id = w.source_cook_id
    left join public.wishes sw on sw.id = w.source_wish_id
    where w.dish_id is null and w.deleted_at is null and btrim(w.title) <> ''
      and (w.source_cook_id is null or lower(btrim(w.title)) <> lower(btrim(sc.title)))
      and (w.source_wish_id is null or lower(btrim(w.title)) <> lower(btrim(sw.title)))
  ), agg as (
    select lower(btrim(n.name)) as name_key,
           (array_agg(btrim(n.name) order by n.at desc))[1] as name,
           count(distinct n.user_id)::integer as user_count,
           count(*)::integer as cook_count,
           max(n.at) as last_seen_at
    from names n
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

-- 「字典裡沒有的菜名」可以列哪些：條件只寫在這裡，清單、標記，以及之後要算有幾個待審的都從這裡讀。
-- 目前是兩個人以上寫過的。人數只給排序用，不能回給後台
create function private.reviewable_dish_names()
returns table (name_key text, name text, last_seen_at timestamptz, review_status text, user_count integer)
language sql
stable
set search_path = ''
as $$
  select u.name_key, u.name, u.last_seen_at, u.review_status, u.user_count
  from public.unmatched_dish_names u
  where u.user_count >= 2
$$;
revoke execute on function private.reviewable_dish_names() from public, anon, authenticated, service_role;

-- 不回人數與筆數，只照人數排序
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
      'name_key', u.name_key, 'name', u.name, 'last_seen_at', u.last_seen_at, 'review_status', u.review_status
    ) order by u.user_count desc, u.last_seen_at desc, u.name_key)
    from private.reviewable_dish_names() u
    where p_status = 'all' or u.review_status = p_status
  ), '[]'::jsonb);
end;
$$;

-- 看得到的才能標記
create or replace function public.admin_review_dish_name(p_admin uuid, p_name_key text, p_status text) returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.assert_admin(p_admin);
  if p_status not in ('new', 'seen', 'skip') then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  update public.unmatched_dish_names u set review_status = p_status, updated_at = now()
    where u.name_key = p_name_key and exists (select 1 from private.reviewable_dish_names() r where r.name_key = u.name_key);
  if not found then
    raise exception 'dish_name_not_found' using errcode = 'P0002';
  end if;
  perform private.audit_admin(p_admin, 'dish_name.review', 'dish_name', p_name_key, jsonb_build_object('status', p_status));
end;
$$;

---------------------------------------------------------------------------
-- 3. AI 對應的抽查、AI 不同意的
---------------------------------------------------------------------------
-- 兩個人以上寫過的菜名（紀錄的菜名，去頭尾空白、轉小寫）。人數只給排序用
create function private.shared_cook_titles()
returns table (title_key text, user_count bigint)
language sql
stable
set search_path = ''
as $$
  select lower(btrim(c.title)), count(distinct c.user_id)
  from public.cooks c
  where c.status = 'published' and c.deleted_at is null and c.purged_at is null
    and c.user_id is not null and btrim(c.title) <> ''
  group by 1
  having count(distinct c.user_id) >= 2
$$;
revoke execute on function private.shared_cook_titles() from public, anon, authenticated, service_role;

create or replace function public.admin_list_ai_matched_dishes(p_admin uuid, p_limit integer default 100) returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.assert_admin(p_admin);
  return coalesce((
    select jsonb_agg(jsonb_build_object('name', r.name, 'dish_id', r.dish_id, 'dish_name', r.dish_name)
                     order by r.user_count desc, r.name, r.dish_id)
    from (
      select min(btrim(c.title)) as name, d.id as dish_id, d.name as dish_name, t.user_count
      from private.shared_cook_titles() t
      join public.cooks c on lower(btrim(c.title)) = t.title_key
        and c.status = 'published' and c.deleted_at is null and c.purged_at is null and c.user_id is not null
      join public.versions v on v.id = c.version_id and v.dish_matched_by = 'ai'
      join public.dishes d on d.id = v.dish_id
      group by t.title_key, t.user_count, d.id, d.name
      order by t.user_count desc, name, d.id
      limit least(greatest(coalesce(p_limit, 100), 1), 200)
    ) r
  ), '[]'::jsonb);
end;
$$;

-- 結尾對到、但 AI 認為是另一道：菜名、現在對到的、AI 覺得的（可能不只一種說法）
create function public.admin_list_disputed_dishes(p_admin uuid, p_limit integer default 100) returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.assert_admin(p_admin);
  return coalesce((
    select jsonb_agg(jsonb_build_object('name', r.name, 'dish_id', r.dish_id, 'dish_name', r.dish_name, 'ai_names', r.ai_names)
                     order by r.user_count desc, r.name, r.dish_id)
    from (
      select min(btrim(c.title)) as name, d.id as dish_id, d.name as dish_name, t.user_count,
             jsonb_agg(distinct o.name) as ai_names
      from private.version_dish_objections o
      join public.versions v on v.id = o.version_id and v.dish_matched_by = 'suffix' and v.dish_id = o.dish_id
      join public.dishes d on d.id = v.dish_id
      join public.cooks c on c.version_id = v.id
        and c.status = 'published' and c.deleted_at is null and c.purged_at is null and c.user_id is not null
      join private.shared_cook_titles() t on t.title_key = lower(btrim(c.title))
      -- 字典補了別名之後，AI 說的可能就是現在這一道
      where private.match_dish(o.name) is distinct from o.dish_id
      group by t.title_key, t.user_count, d.id, d.name
      order by t.user_count desc, name, d.id
      limit least(greatest(coalesce(p_limit, 100), 1), 200)
    ) r
  ), '[]'::jsonb);
end;
$$;

---------------------------------------------------------------------------
-- 4. 修正一道菜
---------------------------------------------------------------------------
-- 套用到所有寫這個菜名的紀錄版本，連同一組的原版與另開的版本（和背景整理一樣，一組是同一道菜）。
-- 記成 admin 之後，complete_organize_cook 與 rematch_dishes 都不再改。選現在這一道＝維持現在的，一樣記成 admin。
-- 動態與跟著它的想做由原本的觸發器同步
create function public.admin_correct_dish(p_admin uuid, p_name text, p_dish_id text) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_key text := lower(btrim(coalesce(p_name, '')));
  v_to jsonb;
  v_from jsonb;
  v_ids uuid[];
begin
  perform private.assert_admin(p_admin);
  select jsonb_build_object('id', d.id, 'name', d.name) into v_to
    from public.dishes d where d.id = p_dish_id and not d.deprecated;
  if v_to is null then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  -- 只有一個人寫過的菜名在後台看不到，也不能改
  if not exists (select 1 from private.shared_cook_titles() t where t.title_key = v_key) then
    raise exception 'dish_name_not_found' using errcode = 'P0002';
  end if;

  -- 最近刪除的也一起改，復原之後才會一致
  with roots as (
    select distinct coalesce(v.branched_from_version_id, v.id) as id
    from public.cooks c join public.versions v on v.id = c.version_id
    where lower(btrim(c.title)) = v_key and c.status = 'published' and c.purged_at is null
  ), locked as (
    select v.id from public.versions v
    where v.id in (select r.id from roots r) or v.branched_from_version_id in (select r.id from roots r)
    order by v.id for update
  )
  select array_agg(l.id) into v_ids from locked l;

  select jsonb_agg(f.dish order by f.dish ->> 'id') into v_from from (
    select distinct case when d.id is null then 'null'::jsonb else jsonb_build_object('id', d.id, 'name', d.name) end as dish
    from public.versions v left join public.dishes d on d.id = v.dish_id
    where v.id = any (v_ids)
  ) f;

  update public.versions v set dish_id = p_dish_id, dish_matched_by = 'admin'
    where v.id = any (v_ids) and (v.dish_id, v.dish_matched_by) is distinct from (p_dish_id, 'admin');
  delete from private.version_dish_objections o where o.version_id = any (v_ids);

  -- 只記從哪一道改成哪一道，不記菜名原文，也不記改了幾筆
  perform private.audit_admin(p_admin, 'dish.correct', null, null, jsonb_build_object('from', v_from, 'to', v_to));
end;
$$;

revoke execute on function public.admin_list_disputed_dishes(uuid, integer) from public, anon, authenticated;
revoke execute on function public.admin_correct_dish(uuid, text, text) from public, anon, authenticated;
grant execute on function public.admin_list_disputed_dishes(uuid, integer) to service_role;
grant execute on function public.admin_correct_dish(uuid, text, text) to service_role;

---------------------------------------------------------------------------
-- 5. 每月匯總：後台修正的自己一類，各類加起來才等於發佈的紀錄
---------------------------------------------------------------------------
create or replace function private.rollup_product_metrics(p_month text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
declare
  v_start timestamptz := (p_month || '-01')::date::timestamp at time zone 'Asia/Taipei';
  v_end timestamptz := ((p_month || '-01')::date + interval '1 month')::timestamp at time zone 'Asia/Taipei';
  v_users integer;
  v_authors integer;
begin
  if p_month !~ '^20[0-9]{2}-(0[1-9]|1[0-2])$' then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  select count(*) into v_users from public.user_profiles p where p.created_at < v_end;
  select count(distinct c.user_id) into v_authors from public.cooks c
    where c.status = 'published' and c.published_at >= v_start and c.published_at < v_end and c.user_id is not null;

  insert into public.product_metrics_monthly (month, metric, segment, value, sample_size)
  select p_month, m.metric, '', m.value, m.sample from (values
    ('users_registered', v_users::numeric, v_users),
    ('cooks_published', (select count(*) from public.cooks c where c.status = 'published' and c.published_at >= v_start and c.published_at < v_end)::numeric, v_users),
    ('cook_authors_ratio', case when v_users > 0 then round(v_authors::numeric / v_users, 4) else 0 end, v_users),
    ('continue_cooks', (select count(*) from public.cook_sources s join public.cooks c on c.id = s.cook_id
        where s.kind = 'continue' and c.status = 'published' and c.published_at >= v_start and c.published_at < v_end)::numeric, v_users),
    ('adopt_cooks', (select count(*) from public.cook_sources s join public.cooks c on c.id = s.cook_id
        where s.kind = 'adopt' and c.status = 'published' and c.published_at >= v_start and c.published_at < v_end)::numeric, v_users),
    ('wishes_added', (select count(*) from public.wishes w where w.created_at >= v_start and w.created_at < v_end)::numeric, v_users),
    ('friendships_accepted', (select count(*) from public.friendships f where f.status = 'accepted' and f.accepted_at >= v_start and f.accepted_at < v_end)::numeric, v_users),
    ('comments', (select count(*) from public.comments c where c.created_at >= v_start and c.created_at < v_end)::numeric, v_users),
    ('reactions', (select count(*) from public.reactions r where r.created_at >= v_start and r.created_at < v_end)::numeric, v_users),
    ('ai_cost_usd', coalesce((select sum(s.total_usd) from public.ai_spend_monthly s where s.month = p_month and s.scope = 'global'), 0)::numeric, v_users)
  ) as m(metric, value, sample)
  on conflict (month, metric, segment) do update
    set value = excluded.value, sample_size = excluded.sample_size, updated_at = now();

  -- 菜名怎麼對到一道菜（14〈AI 整理〉）：這個月發佈的紀錄、收進的想做各有幾筆。只有筆數，不含菜名
  insert into public.product_metrics_monthly (month, metric, segment, value, sample_size)
  select p_month, m.metric, '', m.value, v_users
  from (
    select 'cooks_dish_' || k.by as metric, count(c.by)::numeric as value
    from (values ('exact'), ('suffix'), ('ai'), ('admin'), ('none')) k(by)
    left join (
      select case coalesce(v.dish_matched_by, 'none') when 'dictionary' then 'exact' else coalesce(v.dish_matched_by, 'none') end as by
      from public.cooks c left join public.versions v on v.id = c.version_id
      where c.status = 'published' and c.published_at >= v_start and c.published_at < v_end
    ) c on c.by = k.by
    group by k.by
    union all
    -- 想做沒有記是怎麼對到的，用同一套比對函式回推；other 是跟著來源或從一道菜的頁面收的
    select 'wishes_dish_' || k.by, count(w.by)
    from (values ('exact'), ('suffix'), ('other'), ('none')) k(by)
    left join (
      select case when w.dish_id is null then 'none'
                  when private.match_dish(w.title) = w.dish_id then 'exact'
                  when private.match_dish_suffix(w.title) = w.dish_id then 'suffix'
                  else 'other' end as by
      from public.wishes w where w.created_at >= v_start and w.created_at < v_end
    ) w on w.by = k.by
    group by k.by
  ) m
  on conflict (month, metric, segment) do update
    set value = excluded.value, sample_size = excluded.sample_size, updated_at = now();

  -- 每個事件：次數與有幾個分析 ID 做過（全站一律產生）
  insert into public.product_metrics_monthly (month, metric, segment, value, sample_size)
  select p_month, 'event:' || e.name, '', count(*), count(distinct e.analytics_id)
  from public.product_events e where e.at >= v_start and e.at < v_end
  group by e.name
  on conflict (month, metric, segment) do update
    set value = excluded.value, sample_size = excluded.sample_size, updated_at = now();

  -- 分組細項（依平台的開啟次數）：人數少於 5 的分組不產生；以前產生過現在不夠的也刪掉
  delete from public.product_metrics_monthly where month = p_month and segment like 'platform:%';
  insert into public.product_metrics_monthly (month, metric, segment, value, sample_size)
  select p_month, 'event:app.open', 'platform:' || e.platform, count(*), count(distinct e.analytics_id)
  from public.product_events e where e.at >= v_start and e.at < v_end and e.name = 'app.open'
  group by e.platform
  having count(distinct e.analytics_id) >= 5;
end;
$_$;

-- 今天就看得到想做的菜名，不用等每日排程
select private.refresh_unmatched_dish_names();
