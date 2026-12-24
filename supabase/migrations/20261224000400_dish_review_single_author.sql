-- 2-133（一）只有一個人寫過的菜名，用 AI 給的通用菜名列進字典審查（02 N〈字典審查〉；05 UnmatchedDishName）。
-- 只加一個可以空著的欄位；清單的回傳拿掉 last_seen_at，其他照舊。

-- 這一組的名稱是不是 AI 給的通用菜名；null＝沒有人的紀錄有通用菜名，name 是使用者寫的原文
alter table public.unmatched_dish_names add column suggested_name text;

-- 只多記 suggested_name，其他和 2-132 一樣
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
    select n.user_id, coalesce(n.suggested, n.title) as name, n.suggested, n.at from cook_names n
    union all
    select w.user_id, coalesce(s.suggested, btrim(w.title)), s.suggested, w.created_at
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
           (array_agg(btrim(n.suggested) order by n.at desc) filter (where n.suggested is not null))[1] as suggested_name,
           count(distinct n.user_id)::integer as user_count,
           count(*)::integer as cook_count,
           max(n.at) as last_seen_at
    from names n
    group by 1
  ), up as (
    insert into public.unmatched_dish_names as u (name_key, name, suggested_name, user_count, cook_count, last_seen_at)
      select name_key, name, suggested_name, user_count, cook_count, last_seen_at from agg
      on conflict (name_key) do update
        set name = excluded.name, suggested_name = excluded.suggested_name, user_count = excluded.user_count,
            cook_count = excluded.cook_count, last_seen_at = excluded.last_seen_at, updated_at = now()
    returning 1
  )
  delete from public.unmatched_dish_names u where not exists (select 1 from agg a where a.name_key = u.name_key);
end;
$$;

-- 哪些菜名可以列、列什麼名稱，只寫在這裡：兩個人以上寫過的列菜名；只有一個人寫過的只列 AI 給的通用菜名，沒有就不列。
-- 不回最後一次出現的時間：一個人寫過的菜名加上日期，容易對回那一筆紀錄。人數只給排序用，不能回給後台
drop function private.reviewable_dish_names();
create function private.reviewable_dish_names()
returns table (name_key text, name text, review_status text, user_count integer)
language sql
stable
set search_path = ''
as $$
  select u.name_key, case when u.user_count >= 2 then u.name else u.suggested_name end, u.review_status, u.user_count
  from public.unmatched_dish_names u
  where u.user_count >= 2 or u.suggested_name is not null
$$;
revoke execute on function private.reviewable_dish_names() from public, anon, authenticated, service_role;

-- 人數一樣的照名稱排，不照時間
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
    select jsonb_agg(jsonb_build_object('name_key', u.name_key, 'name', u.name, 'review_status', u.review_status)
                     order by u.user_count desc, u.name_key)
    from private.reviewable_dish_names() u
    where p_status = 'all' or u.review_status = p_status
  ), '[]'::jsonb);
end;
$$;

-- 今天就看得到，不用等每日排程
select private.refresh_unmatched_dish_names();
