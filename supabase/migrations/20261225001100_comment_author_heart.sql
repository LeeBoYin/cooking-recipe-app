-- 2-154 留言被作者按愛心（02 J〈留言的愛心〉）：comment_hearts 多回傳 by_author。
-- 只有料理紀錄算；作者按自己的留言不算。舊版 App 忽略多出來的欄位。

drop function public.comment_hearts(uuid);

create function public.comment_hearts(p_post_id uuid)
returns table (
  comment_id uuid,
  count integer,
  mine boolean,
  by_author boolean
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
    coalesce(bool_or(p.kind = 'cook' and r.user_id = p.author_id and c.user_id is distinct from p.author_id), false)
  from public.comment_reactions r
  join public.comments c on c.id = r.comment_id
  join public.posts p on p.id = c.post_id
  where c.post_id = p_post_id
  group by r.comment_id;
$$;

revoke execute on function public.comment_hearts(uuid) from public, anon, service_role;
grant execute on function public.comment_hearts(uuid) to authenticated;
