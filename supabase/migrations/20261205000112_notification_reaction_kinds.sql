-- 通知中心的反應通知顯示按了哪些反應（02 K、17）
-- my_notifications 多回傳 reaction_kinds：反應通知（type = 'reaction'）裡那幾位（actor_ids，最近最多 3 位）現在對這則動態按了哪些種，
-- 取聯集、依代碼排序；全部取消了就是空陣列；其他類型的通知是 null。
-- 查的是現在的反應，所以通知建立之後才多按的種類也會出現、取消的會消失。
-- 被封鎖的人不算；沒在通知裡的人（例如作者關掉通知期間按的）也不算。
-- 只是多一個欄位，舊版 App 照名字取欄位，不受影響。

drop function public.my_notifications(timestamptz, uuid, integer);

create function public.my_notifications(
  p_before_updated_at timestamptz default null,
  p_before_id uuid default null,
  p_limit integer default 30
)
returns table (
  id uuid,
  type text,
  actor_names text[],
  actor_count integer,
  item_count integer,
  post_id uuid,
  post_kind text,
  post_title text,
  target_cook_id uuid,
  read_at timestamptz,
  updated_at timestamptz,
  reaction_kinds text[]
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
  v_limit integer := least(greatest(coalesce(p_limit, 30), 1), 50);
begin
  return query
  select
    n.id, n.type,
    coalesce((
      select array_agg(i.display_name order by a.ord)
      from unnest(n.actor_ids) with ordinality as a(uid, ord)
      join public.user_identities i on i.user_id = a.uid
      where not private.is_blocked(v_user, a.uid) and private.can_see_identity(a.uid)
    ), '{}'),
    n.actor_count, n.item_count, n.post_id, p.kind,
    case when n.post_id is null then null else coalesce(ck.title, w.title) end,
    n.target_cook_id,
    n.read_at, n.updated_at,
    case when n.type = 'reaction' and n.post_id is not null then coalesce((
      select array_agg(distinct r.kind order by r.kind)
      from public.reactions r
      where r.post_id = n.post_id
        and r.user_id = any (n.actor_ids)
        and not private.is_blocked(v_user, r.user_id)
    ), '{}') end
  from private.visible_notifications(v_user) n
  left join public.posts p on p.id = n.post_id
  left join public.cooks ck on ck.id = n.post_id and p.kind = 'cook'
  left join public.wishes w on w.id = n.post_id and p.kind = 'wish'
  where p_before_updated_at is null
     or (n.updated_at, n.id) < (p_before_updated_at, coalesce(p_before_id, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid))
  order by n.updated_at desc, n.id desc
  limit v_limit;
end;
$$;

revoke execute on function public.my_notifications(timestamptz, uuid, integer) from public, anon, service_role;
grant execute on function public.my_notifications(timestamptz, uuid, integer) to authenticated;
