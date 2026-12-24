-- 產品事件白名單加打開食材介紹（和 packages/core 一致，有測試比對）
create or replace function private.product_event_names()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['app.open', 'screen.view', 'cook.start', 'cook.photos_picked', 'cook.publish', 'cook.abandon', 'cook.draft_saved', 'cook.draft_published', 'cook.edited', 'cook.starred', 'cook.deleted', 'cook.restored', 'version.branched', 'link.pasted', 'share_in.received', 'wish.add', 'wish.cooked', 'wish.marked_done', 'wish.deleted', 'wish_collection.created', 'wish_collection.deleted', 'wish_collection.items_changed', 'friend.added', 'friend.muted', 'friend.removed', 'friend.blocked', 'friend.suggestion_dismissed', 'welcome.hidden', 'invite.created', 'invite.shared', 'invite_card.shown', 'invite_card.closed', 'prompt_card.shown', 'prompt_card.closed', 'social.reaction', 'social.comment', 'social.comment_deleted', 'social.reactors_opened', 'social.comment_reaction', 'notification.opened', 'push.ask', 'push.permission', 'push.toggled', 'push.open', 'feed.end_reached', 'feed.new_loaded', 'feed_recap.shown', 'feed_recap.opened', 'seasonal.shown', 'seasonal.opened', 'seasonal.past_opened', 'seasonal.item_opened', 'public_share.enabled', 'public_share.shared', 'public_share.stopped', 'join_request.handled', 'onboarding.step', 'footprint.shared', 'cook_card.shared', 'feedback.sent', 'settings.changed', 'error']
$$;
