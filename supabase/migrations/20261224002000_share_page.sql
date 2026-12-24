-- 2-141 公開分享頁的畫面要用的資料庫部分（02 L〈公開分享頁〉、16 第四、五節）
-- 1. open_share_link：已登入的人在公開頁上，看得到這筆紀錄時拿到紀錄 ID（頁尾的「在煮啥打開」）
-- 2. set_share_preview 可以傳空的：把預覽圖拿掉，改用全站預設的分享圖
-- 3. 產品事件加公開分享的三個
-- 只加、改函式；不動資料表與現有資料。

---------------------------------------------------------------------------
-- 1. 從公開頁回到 App
---------------------------------------------------------------------------

-- 紀錄 ID 只給本來就看得到這筆的人（和 App 裡同一套 can_view_cook）；公開頁的內容（public_cook）照舊不含 ID。
-- 連結失效、沒有權限、不是啟用中的帳號一律回 null，不分原因
create function public.open_share_link(p_token text)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select x.cook_id
  from private.public_share_cook(p_token) x
  where private.is_active_user()
    and private.can_view_cook((select auth.uid()), x.cook_id);
$$;
revoke execute on function public.open_share_link(text) from public, anon, service_role;
grant execute on function public.open_share_link(text) to authenticated;

---------------------------------------------------------------------------
-- 2. 預覽圖可以拿掉
---------------------------------------------------------------------------

-- 換了代表照：手機先拿掉舊的再做新的，做新的失敗時不會留著舊照片
create or replace function public.set_share_preview(p_cook_id uuid, p_image_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
begin
  if p_image_id is not null and not exists (
    select 1 from storage.objects o
    where o.bucket_id = 'share-previews' and o.name = format('%s/%s.jpg', v_user, p_image_id)
  ) then
    raise exception 'preview_missing' using errcode = '23514';
  end if;
  update public.share_links s set og_image_id = p_image_id
  where s.cook_id = p_cook_id and s.user_id = v_user and s.revoked_at is null;
  if not found then
    raise exception 'share_not_found' using errcode = 'P0002';
  end if;
end;
$$;

---------------------------------------------------------------------------
-- 3. 產品事件白名單（和 packages/core 一致，有測試比對）
---------------------------------------------------------------------------

create or replace function private.product_event_names()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['app.open', 'screen.view', 'cook.start', 'cook.photos_picked', 'cook.publish', 'cook.abandon', 'cook.draft_saved', 'cook.draft_published', 'cook.edited', 'cook.starred', 'cook.deleted', 'cook.restored', 'version.branched', 'link.pasted', 'share_in.received', 'wish.add', 'wish.cooked', 'wish.marked_done', 'wish.deleted', 'wish_collection.created', 'wish_collection.deleted', 'wish_collection.items_changed', 'friend.added', 'friend.muted', 'friend.removed', 'friend.blocked', 'friend.suggestion_dismissed', 'welcome.hidden', 'invite.created', 'invite.shared', 'invite_card.shown', 'invite_card.closed', 'prompt_card.shown', 'prompt_card.closed', 'social.reaction', 'social.comment', 'social.comment_deleted', 'social.reactors_opened', 'social.comment_reaction', 'notification.opened', 'push.ask', 'push.permission', 'push.toggled', 'push.open', 'feed.end_reached', 'feed.new_loaded', 'feed_recap.shown', 'feed_recap.opened', 'seasonal.shown', 'seasonal.opened', 'seasonal.past_opened', 'public_share.enabled', 'public_share.shared', 'public_share.stopped', 'onboarding.step', 'footprint.shared', 'cook_card.shared', 'feedback.sent', 'settings.changed', 'error']
$$;
