-- 想做的清單一次讀完（16 第五節〈想做與下次試試〉、第十二節）：
-- 想做本體、來自哪個網址、做出來的紀錄、來源紀錄、也想做與做過的朋友。
-- 手機原本要一段等一段讀五趟，站在廚房等著看影片時特別慢。只回自己的、沒刪除的，新的在前
create function private.wish_cook_ref(p_viewer uuid, p_cook_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  -- 看不到、已刪除的是 null；看不到身分的人不給名字（can_see_identity 看的是登入的人，和 p_viewer 是同一位）
  select jsonb_build_object(
    'id', c.id,
    'title', c.title,
    'cooked_on', c.cooked_on,
    'mine', c.user_id is not distinct from p_viewer,
    'author_name', case when c.user_id is distinct from p_viewer and private.can_see_identity(c.user_id)
      then (select i.display_name from public.user_identities i where i.user_id = c.user_id) end,
    'thumb_path', (
      select ph.thumb_path from public.photos ph
      where ph.owner_type = 'cook' and ph.owner_id = c.id
      order by ph.sort_order limit 1
    )
  )
  from public.cooks c
  where c.id = p_cook_id and c.deleted_at is null and private.can_view_cook(p_viewer, c.id);
$$;
revoke execute on function private.wish_cook_ref(uuid, uuid) from public, anon, authenticated;

create function public.my_wish_list()
returns table (wish jsonb, ancestor jsonb, cooked jsonb, source jsonb, companions jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
  v_ids uuid[] := array(select w.id from public.wishes w where w.user_id = v_user and w.deleted_at is null);
begin
  return query
  select to_jsonb(w), case when a.id is not null then to_jsonb(a) end,
    private.wish_cook_ref(v_user, w.cooked_cook_id),
    private.wish_cook_ref(v_user, w.source_cook_id),
    to_jsonb(s) - 'wish_id'
  from public.wishes w
  left join public.ancestors a on a.id = w.ancestor_id
  left join private.wish_social(v_user, v_ids) s on s.wish_id = w.id
  where w.id = any (v_ids)
  order by w.created_at desc, w.id desc;
end;
$$;
revoke execute on function public.my_wish_list() from public, anon, authenticated;
grant execute on function public.my_wish_list() to authenticated;
