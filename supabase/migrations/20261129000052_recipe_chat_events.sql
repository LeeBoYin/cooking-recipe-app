-- M1d-3：產品事件白名單拿掉 recipe.refine_by_voice，加和大廚一起寫的三個事件（recipe.chat_turn、chat_answer、chat_undo）。
-- 清單和 packages/core/src/track/events.ts 一致，有測試比對；product_events 的 CHECK 呼叫這個函式，改函式內容即可。
create or replace function private.product_event_names()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array[
    'app.open', 'screen.view',
    'record.start', 'record.publish', 'record.abandon', 'record.draft_saved', 'record.draft_published',
    'record.dictation_used', 'record.ai_filled', 'record.chef_note',
    'recipe.revision_restored', 'recipe.chat_turn', 'recipe.chat_answer', 'recipe.chat_undo', 'import.finished',
    'chat.start', 'chat.message_sent',
    'suggestion.shown', 'suggestion.opened', 'suggestion.bookmarked', 'suggestion.recorded',
    'pantry.add', 'pantry.filter', 'pantry.voice', 'pantry.voice_apply',
    'shopping.add', 'shopping.stock', 'shopping.copied',
    'onboarding.step', 'taste.answered', 'settings.changed', 'error'
  ]
$$;
