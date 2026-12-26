-- 好友還少的人更容易找到朋友（2-156；02 I〈可能認識的人〉、G〈這些人你也認識嗎？〉）。
-- 1. 好友少於 5 位的人，1 位共同好友就列進「可能認識的人」；滿 5 位照舊要 2 位。
--    只有 1 位好友的人，和任何人最多只有 1 位共同好友，照舊的門檻清單一定是空的。
-- 2. 動態最上面的推薦小卡：最多 3 位，狀態存在 user_settings.suggestion_card，App 不能直接改。
-- 3. 「我和朋友」的紅點多一種：有新的可能認識的人。
-- 只加欄位與函式，friend_suggestions 的回傳不變，前一版 App 不受影響。

alter table public.user_settings
  add column suggestion_card jsonb not null default '{"schemaVersion": 1, "appearances": 0}'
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
      suggestion_card));

-- 好友還少：啟用中的好友不到 5 位
create function private.has_few_friends(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select count(*) < 5
  from private.friend_ids(p_user) f(id)
  join public.user_profiles p on p.user_id = f.id and p.status = 'active';
$$;
revoke execute on function private.has_few_friends(uuid) from public, anon, authenticated, service_role;

-- 可能認識的人（清單、新手引導與動態小卡共用）。共同好友多的在前；一樣多時新加入的在前：新朋友也正在找人
create function private.friend_suggestion_rows(p_user uuid, p_limit integer)
returns table (user_id uuid, display_name text, mutual_names text[], more_mutuals boolean, mutual_ids uuid[])
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_min integer := case when private.has_few_friends(p_user) then 1 else 2 end;
begin
  -- 自己不想看
  if not coalesce((select s.show_suggestions from public.user_settings s where s.user_id = p_user), true) then
    return;
  end if;

  return query
  with pairs as (
    select mf.friend_id as mutual_id,
           case when f.user_low_id = mf.friend_id then f.user_high_id else f.user_low_id end as cand_id
    from private.friend_ids(p_user) mf(friend_id)
    join public.user_profiles mp on mp.user_id = mf.friend_id and mp.status = 'active'
    join public.friendships f
      on f.status = 'accepted' and mf.friend_id in (f.user_low_id, f.user_high_id)
  ),
  picked as materialized (
    select p.cand_id, count(*) as n, up.created_at as joined_at
    from pairs p
    join public.user_profiles up on up.user_id = p.cand_id and up.status = 'active'
    where p.cand_id <> p_user
      and not exists (
        select 1 from public.friendships f
        where f.user_low_id = least(p_user, p.cand_id) and f.user_high_id = greatest(p_user, p.cand_id)
      )
      and not private.is_blocked(p_user, p.cand_id)
      and not exists (
        select 1 from public.friend_suggestion_dismissals d
        where d.user_id = p_user and d.dismissed_user_id = p.cand_id
      )
      and not exists (
        select 1 from public.friend_request_declines d
        where d.requester_id = p_user and d.target_id = p.cand_id and d.declined_at > now() - interval '30 days'
      )
      -- 對方不想被列進別人的「可能認識的人」
      and coalesce((select s.suggest_me from public.user_settings s where s.user_id = p.cand_id), true)
    group by p.cand_id, up.created_at
    -- 好友夠多的人：只有 1 位共同好友時，多半只是「某位朋友認識很多人」
    having count(*) >= v_min
    order by count(*) desc, up.created_at desc, p.cand_id
    limit p_limit
  )
  select k.cand_id, ci.display_name, m.mutual_names, m.more_mutuals, m.mutual_ids
  from picked k
  join public.user_identities ci on ci.user_id = k.cand_id
  join private.mutual_friends(p_user, (select array_agg(q.cand_id) from picked q)) m on m.other_id = k.cand_id
  order by k.n desc, k.joined_at desc, k.cand_id;
end;
$$;
revoke execute on function private.friend_suggestion_rows(uuid, integer) from public, anon, authenticated, service_role;

create or replace function public.friend_suggestions()
returns table (user_id uuid, display_name text, mutual_names text[], more_mutuals boolean, mutual_ids uuid[])
language sql
stable
security definer
set search_path = ''
as $$
  select * from private.friend_suggestion_rows(private.require_active_user(), 10);
$$;

---------------------------------------------------------------------------
-- 動態的推薦小卡：第一次有人可以推薦就出現；按掉、看全部，或出現滿 7 天收起；
-- 隔 30 天再出現，最多 3 次。滿 5 位好友就不再出現。
---------------------------------------------------------------------------

-- 現在正在顯示（出現不到 7 天、還沒收起）
create function private.suggestion_card_active(p_state jsonb)
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce((p_state->>'shownAt')::timestamptz > now() - interval '7 days', false);
$$;
revoke execute on function private.suggestion_card_active(jsonb) from public, anon, authenticated, service_role;

-- 小卡上要列的人；不該出現時沒有列
create function private.suggestion_card_people(p_user uuid)
returns table (user_id uuid, display_name text, mutual_names text[], more_mutuals boolean, mutual_ids uuid[])
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_state jsonb;
  v_closed timestamptz;
begin
  select s.suggestion_card into v_state from public.user_settings s where s.user_id = p_user;
  if not found then
    return;
  end if;
  if not private.suggestion_card_active(v_state) and (v_state->>'appearances')::integer > 0 then
    -- 滿 7 天自己收起的，從第 7 天起算
    v_closed := coalesce((v_state->>'shownAt')::timestamptz + interval '7 days', (v_state->>'closedAt')::timestamptz);
    if (v_state->>'appearances')::integer >= 3 or v_closed > now() - interval '30 days' then
      return;
    end if;
  end if;
  if not private.has_few_friends(p_user) then
    return;
  end if;
  return query select * from private.friend_suggestion_rows(p_user, 3);
end;
$$;
revoke execute on function private.suggestion_card_people(uuid) from public, anon, authenticated, service_role;

-- 打開動態時呼叫；只讀，次數等卡片真的畫出來（show_suggestion_card）才算
create function public.suggestion_card()
returns table (user_id uuid, display_name text, mutual_names text[], more_mutuals boolean, mutual_ids uuid[])
language sql
stable
security definer
set search_path = ''
as $$
  select * from private.suggestion_card_people(private.require_active_user());
$$;

-- 卡片（或新手引導的那一步）畫出來時呼叫；回 true 代表這次才開始新的一次
create function public.show_suggestion_card()
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_active_user();
begin
  update public.user_settings s
     set suggestion_card = jsonb_build_object(
       'schemaVersion', 1, 'appearances', least((s.suggestion_card->>'appearances')::integer + 1, 3), 'shownAt', now())
   where s.user_id = v_uid and not private.suggestion_card_active(s.suggestion_card);
  return found;
end;
$$;

create function public.close_suggestion_card()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_active_user();
begin
  update public.user_settings s
     set suggestion_card = (s.suggestion_card - 'shownAt') || jsonb_build_object('closedAt', now())
   where s.user_id = v_uid and s.suggestion_card ? 'shownAt';
end;
$$;

revoke execute on function public.suggestion_card() from public, anon;
grant execute on function public.suggestion_card() to authenticated;
revoke execute on function public.show_suggestion_card() from public, anon;
grant execute on function public.show_suggestion_card() to authenticated;
revoke execute on function public.close_suggestion_card() from public, anon;
grant execute on function public.close_suggestion_card() to authenticated;

---------------------------------------------------------------------------
-- 底部列「我和朋友」的紅點：好友還少的人，有新的可能認識的人（02 I〈「我和朋友」的紅點〉）
---------------------------------------------------------------------------
alter table public.user_settings add column suggestions_seen_at timestamptz;

-- 只看「我和朋友」頁列得出來的前 3 位。變成朋友的朋友的時間＝兩段好友關係比較晚的那一段；
-- 比上次看過的時間晚才算新的，所以同一批人只提醒一次
create function public.has_new_suggestions()
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_active_user();
  v_seen timestamptz;
begin
  if not private.has_few_friends(v_uid) then
    return false;
  end if;
  select s.suggestions_seen_at into v_seen from public.user_settings s where s.user_id = v_uid;
  return exists (
    select 1 from private.friend_suggestion_rows(v_uid, 3) r
    where v_seen is null or (
      select min(greatest(a.accepted_at, b.accepted_at))
      from private.friend_ids(v_uid) m(id)
      join public.friendships a on a.status = 'accepted'
        and a.user_low_id = least(v_uid, m.id) and a.user_high_id = greatest(v_uid, m.id)
      join public.friendships b on b.status = 'accepted'
        and b.user_low_id = least(r.user_id, m.id) and b.user_high_id = greatest(r.user_id, m.id)
    ) > v_seen
  );
end;
$$;

-- 名單在畫面上了（「我和朋友」頁、新手引導那一步）就算看過
create function public.mark_suggestions_seen()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_active_user();
begin
  update public.user_settings s set suggestions_seen_at = now() where s.user_id = v_uid;
end;
$$;
revoke execute on function public.has_new_suggestions() from public, anon;
grant execute on function public.has_new_suggestions() to authenticated;
revoke execute on function public.mark_suggestions_seen() from public, anon;
grant execute on function public.mark_suggestions_seen() to authenticated;

---------------------------------------------------------------------------
-- 產品事件：小卡出現與收起；新手引導的「這些人你也認識嗎？」一步（find_friends）
---------------------------------------------------------------------------
create or replace function private.product_event_names() RETURNS text[]
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$
  select array['app.open', 'screen.view', 'cook.start', 'cook.photos_picked', 'cook.publish', 'cook.abandon', 'cook.draft_saved', 'cook.draft_published', 'cook.edited', 'cook.starred', 'cook.deleted', 'cook.restored', 'version.branched', 'link.pasted', 'share_in.received', 'wish.add', 'wish.cooked', 'wish.marked_done', 'wish.deleted', 'wish_collection.created', 'wish_collection.deleted', 'wish_collection.items_changed', 'friend.added', 'friend.muted', 'friend.removed', 'friend.blocked', 'friend.suggestion_dismissed', 'welcome.hidden', 'invite.created', 'invite.shared', 'suggestion_card.shown', 'suggestion_card.closed', 'invite_card.shown', 'invite_card.closed', 'prompt_card.shown', 'prompt_card.closed', 'social.reaction', 'social.comment', 'social.comment_deleted', 'social.reactors_opened', 'social.comment_reaction', 'notification.opened', 'push.ask', 'push.permission', 'push.toggled', 'push.open', 'feed.end_reached', 'feed.new_loaded', 'feed_recap.shown', 'feed_recap.opened', 'seasonal.shown', 'seasonal.opened', 'seasonal.past_opened', 'seasonal.item_opened', 'seasonal.link_opened', 'public_share.enabled', 'public_share.shared', 'public_share.stopped', 'join_request.handled', 'onboarding.step', 'footprint.shared', 'cook_card.shared', 'feedback.sent', 'settings.changed', 'error']
$$;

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
        when e.name in ('footprint.shared', 'cook_card.shared') and e.props ->> 'result' in ('shared', 'downloaded')
          then 'result:done'
      end as segment
    from public.product_events e
    where e.name in ('onboarding.step', 'push.toggled', 'footprint.shared', 'cook_card.shared')
      and e.at >= (p_month || '-01')::date::timestamp at time zone 'Asia/Taipei'
      and e.at < ((p_month || '-01')::date + interval '1 month')::timestamp at time zone 'Asia/Taipei'
  ) s
  where s.segment is not null
  group by s.name, s.segment
  on conflict (month, metric, segment) do update
    set value = excluded.value, sample_size = excluded.sample_size, updated_at = now()
    where (m.value, m.sample_size) is distinct from (excluded.value, excluded.sample_size);
$$;
