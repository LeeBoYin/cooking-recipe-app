-- 2-33 想做清單的「也想做」「做過」（02 C〈誰也想做、誰做過〉）
-- 一次回傳一批自己的想做的人數與名字（和 feed_page 的 wish 同一套計算：private.wish_social）。
-- 只算呼叫者自己、沒刪除的想做；別人的 ID 或已刪除的直接略過（不回傳任何列）。名單面板沿用 wish_companions。
create function public.wish_list_social(p_ids uuid[])
returns table (
  wish_id uuid,
  also_count integer,
  also_name text,
  also_user_ids uuid[],
  cooked_count integer,
  cooked_name text,
  cooked_user_ids uuid[]
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
  v_ids uuid[];
begin
  if cardinality(coalesce(p_ids, '{}')) > 200 then
    raise exception 'invalid_argument: p_ids' using errcode = '22023';
  end if;
  select coalesce(array_agg(w.id), '{}') into v_ids
    from public.wishes w
    where w.id = any (coalesce(p_ids, '{}')) and w.user_id = v_user and w.deleted_at is null;
  if cardinality(v_ids) = 0 then
    return;
  end if;
  return query
  select s.wish_id, s.also_count, s.also_name, s.also_user_ids, s.cooked_count, s.cooked_name, s.cooked_user_ids
  from private.wish_social(v_user, v_ids) s;
end;
$$;
revoke execute on function public.wish_list_social(uuid[]) from public, anon, service_role;
grant execute on function public.wish_list_social(uuid[]) to authenticated;
