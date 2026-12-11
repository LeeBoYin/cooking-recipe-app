-- 2-42 字典更新後，程式比對出來的一道菜全部重算（16〈字典（唯讀）〉；05 衍生欄位、Wish〈想做的一道菜〉）。
-- private.rematch_dishes 取代 rematch_unmatched_versions。和舊版 App、現有資料相容：只換內部函式，
-- 現有的 dish_id 在部署時的字典匯入一起重算（結果空的保留原本的；ai、admin 不動）。

---------------------------------------------------------------------------
-- 1. 重新比對
---------------------------------------------------------------------------
create function private.rematch_dishes()
returns integer
language plpgsql
set search_path = ''
as $$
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
  return v_count + v_n;
end;
$$;

---------------------------------------------------------------------------
-- 2. 匯入字典之後改呼叫 rematch_dishes
---------------------------------------------------------------------------
create or replace function private.import_dictionaries(p_data jsonb)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_version text;
begin
  v_version := private.import_dictionaries_core(p_data);
  perform private.rematch_dishes();
  return v_version;
end;
$$;

drop function private.rematch_unmatched_versions();

revoke execute on function private.rematch_dishes(), private.import_dictionaries(jsonb)
  from public, anon, authenticated, service_role;
