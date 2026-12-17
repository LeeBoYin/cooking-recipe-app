-- 動態的「加到主畫面」與「通知」小卡（2-93；02 G〈安裝與通知的提醒卡片〉）。
-- 這支手機有沒有安裝、通知權限由 App 即時判斷，傳要問哪一種（install、push）進來；
-- 要不要出現、出現過幾次、什麼時候收起在這裡判斷。狀態存在 user_settings.prompt_cards，App 不能直接改。
-- 只加欄位與函式，前一版 App 不受影響。

alter table public.user_settings
  add column prompt_cards jsonb not null default '{"schemaVersion": 1}'
    check (extensions.jsonb_matches_schema(
      '{
        "type": "object",
        "additionalProperties": false,
        "required": ["schemaVersion"],
        "properties": {
          "schemaVersion": {"const": 1},
          "opens": {"type": "integer", "minimum": 0, "maximum": 3},
          "openedAt": {"type": "string"},
          "install": {"$ref": "#/$defs/card"},
          "push": {"$ref": "#/$defs/card"}
        },
        "$defs": {
          "card": {
            "type": "object",
            "additionalProperties": false,
            "required": ["appearances"],
            "properties": {
              "appearances": {"type": "integer", "minimum": 0, "maximum": 2},
              "shownAt": {"type": "string"},
              "closedAt": {"type": "string"}
            }
          }
        }
      }',
      prompt_cards));

-- 朋友最近一次回應我是什麼時候（留言、反應、好友邀請、請你來看、想做、接著做…）。系統給的通知不算
create function private.last_friend_activity(p_user uuid)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select max(n.updated_at) from public.notifications n
  where n.user_id = p_user and n.type not in ('feedback_reply', 'system_alert');
$$;
revoke execute on function private.last_friend_activity(uuid) from public, anon, authenticated, service_role;

-- 依目前狀態算出新狀態（不寫入）。回 { state, show, expired }
create function private.prompt_card_next(p_user uuid, p_state jsonb, p_invite jsonb, p_kind text, p_asked boolean)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_state jsonb := p_state;
  v_card jsonb := p_state->p_kind;
  v_count integer := coalesce((p_state->p_kind->>'appearances')::integer, 0);
  v_shown timestamptz := (p_state->p_kind->>'shownAt')::timestamptz;
  v_closed timestamptz := (p_state->p_kind->>'closedAt')::timestamptz;
  v_opens integer := coalesce((p_state->>'opens')::integer, 0);
  v_opened timestamptz := (p_state->>'openedAt')::timestamptz;
  v_expired boolean := false;
  v_show boolean;
begin
  -- 「打開過至少 3 次」：相隔 30 分鐘以上算另一次；數到 3 就不再寫
  if p_kind = 'install' and v_opens < 3 and (v_opened is null or v_opened <= now() - interval '30 minutes') then
    v_opens := v_opens + 1;
    v_state := v_state || jsonb_build_object('opens', v_opens, 'openedAt', now());
  end if;

  -- 出現滿 7 天沒按就自己收起，收起的時間是第 7 天
  if v_shown is not null and v_shown <= now() - interval '7 days' then
    v_closed := v_shown + interval '7 days';
    v_shown := null;
    v_expired := true;
  end if;

  -- 這支手機問過推播、帳號裡卻沒有紀錄（這個功能上線前按過「先不要」）：當成剛剛收起
  if p_kind = 'push' and p_asked and v_card is null then
    v_count := 1;
    v_closed := now();
  end if;

  v_show := v_shown is not null;
  if not v_show
     -- 邀請朋友卡片正在的時候不開始新的一次（同一次只放一張，免得還沒看到就開始算 7 天）
     and not coalesce((p_invite->>'shownAt')::timestamptz > now() - interval '7 days', false)
     -- 只在朋友剛回應你的時候提
     and coalesce(private.last_friend_activity(p_user) >= now() - interval '3 days', false) then
    if v_count = 0 then
      v_show := p_kind = 'push' or (v_opens >= 3 and exists (
        select 1 from public.user_profiles u where u.user_id = p_user and u.created_at <= now() - interval '3 days'));
    elsif v_count = 1 then
      v_show := v_closed <= now() - interval '30 days';
    end if;
  end if;

  if v_count > 0 or v_card is not null then
    v_state := v_state || jsonb_build_object(p_kind, jsonb_strip_nulls(jsonb_build_object(
      'appearances', v_count, 'shownAt', v_shown, 'closedAt', v_closed)));
  end if;

  return jsonb_build_object('state', v_state, 'show', v_show, 'expired', v_expired);
end;
$$;
revoke execute on function private.prompt_card_next(uuid, jsonb, jsonb, text, boolean) from public, anon, authenticated, service_role;

-- 打開動態時呼叫。回 {show, expired}；expired＝這次呼叫才發現滿 7 天收起（給產品事件用）。
-- 出現的次數與 7 天要等卡片真的畫出來（show_prompt_card）才開始算。
create function public.prompt_card(p_kind text, p_asked boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_active_user();
  v_state jsonb;
  v_invite jsonb;
  v_next jsonb;
begin
  if p_kind is null or p_kind not in ('install', 'push') then
    raise exception 'invalid_kind';
  end if;
  -- 先不鎖：大多數時候狀態不會變（同 invite_card，2-79）
  select s.prompt_cards, s.invite_card into v_state, v_invite from public.user_settings s where s.user_id = v_uid;
  if not found then
    return jsonb_build_object('show', false, 'expired', false);
  end if;
  v_next := private.prompt_card_next(v_uid, v_state, v_invite, p_kind, p_asked);
  if v_next->'state' is distinct from v_state then
    select s.prompt_cards, s.invite_card into v_state, v_invite from public.user_settings s where s.user_id = v_uid for update;
    v_next := private.prompt_card_next(v_uid, v_state, v_invite, p_kind, p_asked);
    update public.user_settings s set prompt_cards = v_next->'state'
     where s.user_id = v_uid and s.prompt_cards is distinct from v_next->'state';
  end if;
  return v_next - 'state';
end;
$$;

-- 卡片畫出來時呼叫：開始新的一次（回 true）；已經在顯示、或兩次都用完就什麼都不做（回 false）
create function public.show_prompt_card(p_kind text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_active_user();
  v_card jsonb;
  v_count integer;
begin
  if p_kind is null or p_kind not in ('install', 'push') then
    raise exception 'invalid_kind';
  end if;
  select s.prompt_cards->p_kind into v_card from public.user_settings s where s.user_id = v_uid for update;
  if not found or coalesce(v_card ? 'shownAt', false) then
    return false;
  end if;
  v_count := coalesce((v_card->>'appearances')::integer, 0);
  if v_count >= 2 then
    return false;
  end if;
  update public.user_settings s
     set prompt_cards = s.prompt_cards || jsonb_build_object(p_kind, jsonb_build_object('appearances', v_count + 1, 'shownAt', now()))
   where s.user_id = v_uid;
  return true;
end;
$$;

-- 按了卡片上的按鈕、說明面板的「先不要」、通知中心提示卡的 ✕ 都呼叫。
-- p_done＝已經開好了，之後不再出現。沒有卡片在顯示、也沒提過時，算提過一次
create function public.close_prompt_card(p_kind text, p_done boolean default false)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_active_user();
  v_card jsonb;
  v_count integer;
begin
  if p_kind is null or p_kind not in ('install', 'push') then
    raise exception 'invalid_kind';
  end if;
  select s.prompt_cards->p_kind into v_card from public.user_settings s where s.user_id = v_uid for update;
  if not found then
    return;
  end if;
  v_count := coalesce((v_card->>'appearances')::integer, 0);
  if p_done then
    v_count := 2;
  elsif coalesce(v_card ? 'shownAt', false) then
    null;
  elsif v_count = 0 then
    v_count := 1;
  else
    return;
  end if;
  update public.user_settings s
     set prompt_cards = s.prompt_cards || jsonb_build_object(p_kind, jsonb_build_object('appearances', v_count, 'closedAt', now()))
   where s.user_id = v_uid;
end;
$$;

revoke execute on function public.prompt_card(text, boolean) from public, anon, service_role;
grant execute on function public.prompt_card(text, boolean) to authenticated;
revoke execute on function public.show_prompt_card(text) from public, anon, service_role;
grant execute on function public.show_prompt_card(text) to authenticated;
revoke execute on function public.close_prompt_card(text, boolean) from public, anon, service_role;
grant execute on function public.close_prompt_card(text, boolean) to authenticated;

-- 產品事件白名單補 prompt_card.shown、prompt_card.closed（和 packages/core 一致，有測試比對）
create or replace function private.product_event_names()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['app.open', 'screen.view', 'cook.start', 'cook.photos_picked', 'cook.publish', 'cook.abandon', 'cook.draft_saved', 'cook.draft_published', 'cook.edited', 'cook.starred', 'cook.deleted', 'cook.restored', 'version.branched', 'link.pasted', 'share_in.received', 'wish.add', 'wish.cooked', 'wish.marked_done', 'wish.deleted', 'wish_collection.created', 'wish_collection.deleted', 'wish_collection.items_changed', 'friend.added', 'friend.muted', 'friend.removed', 'friend.blocked', 'friend.suggestion_dismissed', 'welcome.hidden', 'invite.created', 'invite.shared', 'invite_card.shown', 'invite_card.closed', 'prompt_card.shown', 'prompt_card.closed', 'social.reaction', 'social.comment', 'social.comment_deleted', 'social.reactors_opened', 'social.comment_reaction', 'notification.opened', 'push.ask', 'push.permission', 'push.toggled', 'feed.end_reached', 'feed.new_loaded', 'feed_recap.shown', 'feed_recap.opened', 'onboarding.step', 'footprint.shared', 'cook_card.shared', 'feedback.sent', 'settings.changed', 'error']
$$;
