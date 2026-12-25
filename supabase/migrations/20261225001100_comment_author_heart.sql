-- 2-154 留言被主人按愛心（02 J〈留言的愛心〉）：comment_hearts 多回傳 by_host。
-- 第一層留言的主人是紀錄的作者，回覆的主人是第一層留言的人（那則刪掉或看不到就沒有）。
-- 只有料理紀錄算；按自己的不算。舊版 App 忽略多出來的欄位。

drop function public.comment_hearts(uuid);

create function public.comment_hearts(p_post_id uuid)
returns table (
  comment_id uuid,
  count integer,
  mine boolean,
  by_host boolean
)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    r.comment_id,
    count(*)::int,
    bool_or(r.user_id = (select auth.uid())),
    coalesce(bool_or(p.kind = 'cook' and r.user_id = h.user_id and c.user_id is distinct from h.user_id), false)
  from public.comment_reactions r
  join public.comments c on c.id = r.comment_id
  join public.posts p on p.id = c.post_id
  left join public.comments top on top.id = c.parent_comment_id
  cross join lateral (select case when c.parent_comment_id is null then p.author_id else top.user_id end as user_id) h
  where c.post_id = p_post_id
  group by r.comment_id;
$$;

revoke execute on function public.comment_hearts(uuid) from public, anon, service_role;
grant execute on function public.comment_hearts(uuid) to authenticated;
