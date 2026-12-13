-- 動態的「邀請朋友」卡片（2-47；02 G〈邀請朋友卡片的時機〉）。
-- 什麼時候出現、什麼時候收起全部在這裡判斷；狀態存在 user_settings.invite_card，App 不能直接改。

alter table public.user_settings
  add column invite_card jsonb not null default '{"schemaVersion": 1, "appearances": 0}'
    check (extensions.jsonb_matches_schema(
      '{
        "type": "object",
        "additionalProperties": false,
        "required": ["schemaVersion", "appearances"],
        "properties": {
          "schemaVersion": {"const": 1},
          "appearances": {"type": "integer", "minimum": 0, "maximum": 3},
          "shownAt": {"type": "string"},
          "closedAt": {"type": "string"}
        }
      }',
      invite_card));

-- 打開動態時呼叫。回 {show, remaining, started}；started＝這次呼叫才開始的新一次
-- （'first' 或 'again'），給產品事件用，其他時候是 null。
create function public.invite_card()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_active_user();
  v_state jsonb;
  v_shown timestamptz;
  v_closed timestamptz;
  v_count integer;
  v_remaining integer;
  v_full boolean;
  v_started text;
begin
  -- 鎖住這一列：兩個裝置同時打開動態時只算一次
  select s.invite_card into v_state from public.user_settings s where s.user_id = v_uid for update;
  if not found then
    return jsonb_build_object('show', false, 'remaining', 0, 'started', null);
  end if;
  v_count := (v_state->>'appearances')::integer;
  v_shown := (v_state->>'shownAt')::timestamptz;
  v_closed := (v_state->>'closedAt')::timestamptz;

  -- 名額（和 create_invite 同一個算法）與全站人數上限
  v_remaining := greatest((select c.invite_quota from public.app_config c) - private.invite_quota_used(v_uid), 0);
  v_full := (select count(*) from public.user_profiles)
    + (select count(*) from public.invites i where i.status = 'pending' and i.expires_at > now())
    >= (select c.max_users from public.app_config c);

  -- 出現滿 7 天算自己收起，收起的時間是第 7 天（不是現在發現的時候），隔 30 天從那時起算
  if v_shown is not null and v_shown <= now() - interval '7 days' then
    v_closed := v_shown + interval '7 days';
    v_shown := null;
  end if;

  if v_remaining = 0 or v_full then
    if v_shown is not null then
      v_closed := now();
      v_shown := null;
    end if;
  elsif v_shown is null then
    if v_count = 0 then
      if exists (select 1 from public.cooks c
                  where c.user_id = v_uid and c.status = 'published' and c.deleted_at is null) then
        v_started := 'first';
      end if;
    elsif v_count < 3
      and v_closed <= now() - interval '30 days'
      and not exists (select 1 from public.invites i
                       where i.invited_by = v_uid and i.counts_toward_quota
                         and i.created_at > now() - interval '30 days')
      and exists (select 1 from public.cooks c
                   where c.user_id = v_uid and c.status = 'published' and c.deleted_at is null
                     and c.published_at > now() - interval '24 hours') then
      v_started := 'again';
    end if;
    if v_started is not null then
      v_count := v_count + 1;
      v_shown := now();
    end if;
  end if;

  update public.user_settings s
     set invite_card = jsonb_strip_nulls(jsonb_build_object(
           'schemaVersion', 1, 'appearances', v_count, 'shownAt', v_shown, 'closedAt', v_closed))
   where s.user_id = v_uid
     and s.invite_card is distinct from jsonb_strip_nulls(jsonb_build_object(
           'schemaVersion', 1, 'appearances', v_count, 'shownAt', v_shown, 'closedAt', v_closed));

  return jsonb_build_object('show', v_shown is not null, 'remaining', v_remaining, 'started', v_started);
end;
$$;

-- 「邀請好友」與「我知道了」都呼叫；沒有正在顯示的就什麼都不做
create function public.close_invite_card()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_active_user();
begin
  update public.user_settings s
     set invite_card = (s.invite_card - 'shownAt') || jsonb_build_object('closedAt', now())
   where s.user_id = v_uid and s.invite_card ? 'shownAt';
end;
$$;

revoke execute on function public.invite_card() from public, anon;
grant execute on function public.invite_card() to authenticated;
revoke execute on function public.close_invite_card() from public, anon;
grant execute on function public.close_invite_card() to authenticated;

-- 產品事件白名單補 invite_card.shown、invite_card.closed（和 packages/core 一致，有測試比對）
create or replace function private.product_event_names()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['app.open', 'screen.view', 'cook.start', 'cook.photos_picked', 'cook.publish', 'cook.abandon', 'cook.draft_saved', 'cook.draft_published', 'cook.edited', 'cook.starred', 'cook.deleted', 'cook.restored', 'version.branched', 'link.pasted', 'share_in.received', 'wish.add', 'wish.cooked', 'wish.marked_done', 'wish.deleted', 'wish_collection.created', 'wish_collection.deleted', 'wish_collection.items_changed', 'friend.added', 'friend.muted', 'friend.removed', 'friend.blocked', 'friend.suggestion_dismissed', 'welcome.hidden', 'invite.created', 'invite.shared', 'invite_card.shown', 'invite_card.closed', 'social.reaction', 'social.comment', 'social.comment_deleted', 'social.reactors_opened', 'social.comment_reaction', 'notification.opened', 'push.ask', 'push.permission', 'push.toggled', 'feed.end_reached', 'feed.new_loaded', 'onboarding.step', 'settings.changed', 'error']
$$;
