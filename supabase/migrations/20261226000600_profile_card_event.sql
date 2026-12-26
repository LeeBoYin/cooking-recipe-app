-- 2-157 個人圖卡：產品事件白名單加 profile_card.shared（和 packages/core 一致，有測試比對），
-- 每月匯總也算它的分享次數。只加新的事件，既有的資料不動。

create or replace function private.product_event_names() RETURNS text[]
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$
  select array['app.open', 'screen.view', 'cook.start', 'cook.photos_picked', 'cook.publish', 'cook.abandon', 'cook.draft_saved', 'cook.draft_published', 'cook.edited', 'cook.starred', 'cook.deleted', 'cook.restored', 'version.branched', 'link.pasted', 'share_in.received', 'wish.add', 'wish.cooked', 'wish.marked_done', 'wish.deleted', 'wish_collection.created', 'wish_collection.deleted', 'wish_collection.items_changed', 'friend.added', 'friend.muted', 'friend.removed', 'friend.blocked', 'friend.suggestion_dismissed', 'welcome.hidden', 'invite.created', 'invite.shared', 'suggestion_card.shown', 'suggestion_card.closed', 'invite_card.shown', 'invite_card.closed', 'prompt_card.shown', 'prompt_card.closed', 'social.reaction', 'social.comment', 'social.comment_deleted', 'social.reactors_opened', 'social.comment_reaction', 'notification.opened', 'push.ask', 'push.permission', 'push.toggled', 'push.open', 'feed.end_reached', 'feed.new_loaded', 'feed_recap.shown', 'feed_recap.opened', 'seasonal.shown', 'seasonal.opened', 'seasonal.past_opened', 'seasonal.item_opened', 'seasonal.link_opened', 'public_share.enabled', 'public_share.shared', 'public_share.stopped', 'join_request.handled', 'onboarding.step', 'footprint.shared', 'cook_card.shared', 'profile_card.shared', 'feedback.sent', 'settings.changed', 'error']
$$;

-- 和前一版相同，只多一個事件（取消的分享不算）
create or replace function private.rollup_event_segments(p_month text) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO ''
    AS $$
  insert into public.product_metrics_monthly as m (month, metric, segment, value, sample_size)
  select p_month, 'event:' || s.name, s.segment, count(*), count(distinct s.analytics_id)
  from (
    select e.name, e.analytics_id,
      case
        -- 新手引導每一步的開始、完成、跳過
        when e.name = 'onboarding.step'
          and e.props ->> 'step' in ('inviter_cooks', 'find_friends', 'install', 'done', 'vision')
          and e.props ->> 'action' in ('start', 'complete', 'skip')
          then 'step:' || (e.props ->> 'step') || ':' || (e.props ->> 'action')
        -- 推播的開啟（關閉不算）
        when e.name = 'push.toggled' and e.props ->> 'enabled' = 'true' then 'enabled:true'
        -- 圖卡分享：取消的不算
        when e.name in ('footprint.shared', 'cook_card.shared', 'profile_card.shared') and e.props ->> 'result' in ('shared', 'downloaded')
          then 'result:done'
      end as segment
    from public.product_events e
    where e.name in ('onboarding.step', 'push.toggled', 'footprint.shared', 'cook_card.shared', 'profile_card.shared')
      and e.at >= (p_month || '-01')::date::timestamp at time zone 'Asia/Taipei'
      and e.at < ((p_month || '-01')::date + interval '1 month')::timestamp at time zone 'Asia/Taipei'
  ) s
  where s.segment is not null
  group by s.name, s.segment
  on conflict (month, metric, segment) do update
    set value = excluded.value, sample_size = excluded.sample_size, updated_at = now()
    where (m.value, m.sample_size) is distinct from (excluded.value, excluded.sample_size);
$$;
