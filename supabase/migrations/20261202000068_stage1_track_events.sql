-- 階段一的產品事件白名單（14 第三節）：App、發紀錄、紀錄、參考連結、想做、新手引導、設定、錯誤。
-- 和 packages/core 的白名單一致（有測試比對）
create or replace function private.product_event_names()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['app.open', 'screen.view', 'cook.start', 'cook.photos_picked', 'cook.publish', 'cook.abandon', 'cook.draft_saved', 'cook.draft_published', 'cook.edited', 'cook.starred', 'cook.deleted', 'cook.restored', 'version.branched', 'link.pasted', 'share_in.received', 'wish.add', 'wish.cooked', 'wish.deleted', 'onboarding.step', 'settings.changed', 'error']
$$;
