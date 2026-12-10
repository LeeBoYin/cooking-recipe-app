-- 想做的清單改排序（02 C〈清單〉）：最近有加入想做的在前（剛建的空清單照建立時間）；
-- 封面的 4 格改照加入清單的時間，新的在前。只換函式內容，回傳欄位與權限不變。
create or replace function public.my_wish_collections()
returns table (
  id uuid,
  name text,
  created_at timestamptz,
  open_count integer,
  done_count integer,
  cover_wish_ids uuid[]
)
language sql
stable
security definer
set search_path = ''
as $$
  select c.id, c.name, c.created_at,
    coalesce(s.open_count, 0), coalesce(s.done_count, 0), coalesce(cv.ids, '{}')
  from public.wish_collections c
  left join lateral (
    select count(*) filter (where w.cooked_cook_id is null and w.done_at is null)::integer as open_count,
           count(*) filter (where w.cooked_cook_id is not null or w.done_at is not null)::integer as done_count,
           max(i.created_at) as last_added_at
    from public.wish_collection_items i
    join public.wishes w on w.id = i.wish_id and w.deleted_at is null
    where i.collection_id = c.id
  ) s on true
  left join lateral (
    select array_agg(t.id order by t.added_at desc, t.created_at desc, t.id desc) as ids
    from (
      select w.id, w.created_at, i.created_at as added_at from public.wish_collection_items i
      join public.wishes w on w.id = i.wish_id and w.deleted_at is null
      where i.collection_id = c.id
      order by i.created_at desc, w.created_at desc, w.id desc
      limit 4
    ) t
  ) cv on true
  where c.user_id = (select auth.uid()) and c.deleted_at is null
  order by greatest(c.created_at, s.last_added_at) desc, c.id desc;
$$;
