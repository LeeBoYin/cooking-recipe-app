-- 2-98 編輯留言：只有留言的人本人可以改自己的留言與回覆
-- 不重發通知、不動 created_at、不留版本記錄；空白與過長由資料表的檢查擋下（23514、22001）。

create function public.update_comment(p_id uuid, p_text text)
returns public.comments
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
  v_row public.comments;
begin
  select * into v_row from public.comments c where c.id = p_id for update;
  if not found
     or v_row.deleted_at is not null
     or not private.can_view_post(v_user, v_row.post_id) then
    raise exception 'comment_not_found' using errcode = 'P0002';
  end if;
  -- 動態的作者也不能改別人的留言
  if v_row.user_id is distinct from v_user then
    raise exception 'comment_forbidden' using errcode = '42501';
  end if;
  update public.comments c set text = btrim(p_text) where c.id = p_id
  returning * into v_row;
  return v_row;
end;
$$;

revoke execute on function public.update_comment(uuid, text) from public, anon, service_role;
grant execute on function public.update_comment(uuid, text) to authenticated;
