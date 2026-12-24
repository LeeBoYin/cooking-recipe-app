-- 安裝與通知的提醒卡片（02 G）只在朋友剛回應時出現：「有人想加入煮啥」是陌生人送的，不算朋友回應。
-- 只改函式；不動資料表與現有資料。
create or replace function private.last_friend_activity(p_user uuid)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select max(n.updated_at) from public.notifications n
  where n.user_id = p_user and n.type not in ('feedback_reply', 'system_alert', 'seasonal_draft', 'join_request');
$$;
