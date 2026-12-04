-- 2-22 想做先標成做過了：wishes.done_at（可以是空的）與標記、復原的函式，以及產品事件 wish.marked_done。
-- 做過了 = cooked_cook_id 或 done_at 有值；之後寫出紀錄時 cooked_cook_id 照舊補上，done_at 保留。

alter table public.wishes add column done_at timestamptz;

-- 標成做過了：只能改自己的、沒刪除的想做；已經標過就保留原本的時間
create function public.mark_wish_done(p_id uuid)
returns public.wishes
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
  v_wish public.wishes;
begin
  update public.wishes w set done_at = coalesce(w.done_at, now())
    where w.id = p_id and w.user_id = v_user and w.deleted_at is null
    returning * into v_wish;
  if not found then
    raise exception 'wish_not_found' using errcode = 'P0002';
  end if;
  return v_wish;
end;
$$;

-- 復原標記：done_at 清空（寫出來的紀錄仍然算做過了）
create function public.unmark_wish_done(p_id uuid)
returns public.wishes
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
  v_wish public.wishes;
begin
  update public.wishes w set done_at = null
    where w.id = p_id and w.user_id = v_user and w.deleted_at is null
    returning * into v_wish;
  if not found then
    raise exception 'wish_not_found' using errcode = 'P0002';
  end if;
  return v_wish;
end;
$$;

revoke all on function public.mark_wish_done(uuid), public.unmark_wish_done(uuid) from public, anon, service_role;
grant execute on function public.mark_wish_done(uuid), public.unmark_wish_done(uuid) to authenticated;

-- 產品事件白名單（和 packages/core 一致，有測試比對）：加 wish.marked_done
create or replace function private.product_event_names()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['app.open', 'screen.view', 'cook.start', 'cook.photos_picked', 'cook.publish', 'cook.abandon', 'cook.draft_saved', 'cook.draft_published', 'cook.edited', 'cook.starred', 'cook.deleted', 'cook.restored', 'version.branched', 'link.pasted', 'share_in.received', 'wish.add', 'wish.cooked', 'wish.marked_done', 'wish.deleted', 'friend.added', 'friend.muted', 'friend.removed', 'friend.blocked', 'friend.suggestion_dismissed', 'welcome.hidden', 'invite.created', 'invite.shared', 'social.reaction', 'social.comment', 'social.comment_deleted', 'notification.opened', 'push.ask', 'push.permission', 'push.toggled', 'feed.end_reached', 'feed.new_loaded', 'onboarding.step', 'settings.changed', 'error']
$$;
