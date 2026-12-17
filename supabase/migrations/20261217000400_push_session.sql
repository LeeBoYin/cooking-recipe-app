-- 推播只送給「那次登入還在」的手機（02 K）：登出（這台或所有裝置）後，這支手機不再收到原帳號的通知。
-- 1. push_subscriptions 多一欄 session_id：subscribe_push 從登入憑證記下，重新登入後打開 App 會更新
-- 2. push_prepare 只回「auth.sessions 裡那次登入還在」的訂閱
-- 只加一欄、換兩支函式，參數與回傳不變，和前一版 App 相容。改版前的訂閱沒有 session_id：帳號只要還有登入就照送。
-- 訂閱不刪：手機上的訂閱還在，重新登入後接得回來，不必重訂。

alter table public.push_subscriptions add column session_id uuid;

create or replace function public.subscribe_push(p_endpoint text, p_p256dh text, p_auth_secret text, p_platform text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
  v_session uuid := nullif(auth.jwt() ->> 'session_id', '')::uuid;
begin
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth_secret, platform, session_id)
  values (v_user, p_endpoint, p_p256dh, p_auth_secret, p_platform, v_session)
  on conflict (endpoint) do update set
    user_id = excluded.user_id,
    p256dh = excluded.p256dh,
    auth_secret = excluded.auth_secret,
    platform = excluded.platform,
    session_id = excluded.session_id,
    failure_count = 0;

  delete from public.push_subscriptions s
  where s.user_id = v_user
    and s.id in (
      select o.id from public.push_subscriptions o
      where o.user_id = v_user
      order by o.created_at desc, o.id desc
      offset 10
    );
end;
$$;

create or replace function public.push_prepare(p_notification_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  n public.notifications;
  v_names text[];
  v_kind text;
  v_title text;
  v_subs jsonb;
  v_reactions text[];
begin
  select * into n from public.notifications x where x.id = p_notification_id and x.read_at is null;
  if not found then
    return null;
  end if;
  if not exists (select 1 from private.visible_notifications(n.user_id) v where v.id = n.id) then
    return null;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth_secret)), '[]')
    into v_subs
  from public.push_subscriptions s
  where s.user_id = n.user_id
    -- 那次登入還在才送；沒記到是哪一次的（改版前的訂閱），帳號有任何登入就送
    and exists (
      select 1 from auth.sessions a
      where a.user_id = s.user_id
        and (s.session_id is null or a.id = s.session_id)
        and (a.not_after is null or a.not_after > now())
    );
  if jsonb_array_length(v_subs) = 0 then
    return null;
  end if;

  -- 可見範圍的判斷用「收通知的人」的身分
  perform set_config('request.jwt.claims', json_build_object('sub', n.user_id, 'role', 'authenticated')::text, true);

  select coalesce(array_agg(i.display_name order by a.ord), '{}') into v_names
  from unnest(n.actor_ids) with ordinality as a(uid, ord)
  join public.user_identities i on i.user_id = a.uid
  where not private.is_blocked(n.user_id, a.uid) and private.can_see_identity(a.uid);

  if n.post_id is not null then
    select p.kind, coalesce(ck.title, w.title) into v_kind, v_title
    from public.posts p
    left join public.cooks ck on ck.id = p.id and p.kind = 'cook'
    left join public.wishes w on w.id = p.id and p.kind = 'wish'
    where p.id = n.post_id;
  end if;

  -- 反應通知：延遲期間反應全取消了就沒東西可說，不推
  if n.type = 'reaction' and n.post_id is not null then
    v_reactions := private.notification_reaction_kinds(n.user_id, n.post_id, n.actor_ids);
    if cardinality(v_reactions) = 0 then
      return null;
    end if;
  end if;

  return jsonb_build_object(
    'type', n.type,
    'actor_names', to_jsonb(v_names),
    'actor_count', n.actor_count,
    'post_id', n.post_id,
    'post_kind', v_kind,
    'post_title', v_title,
    'target_cook_id', n.target_cook_id,
    'reaction_kinds', to_jsonb(v_reactions),
    'feedback_id', n.feedback_id,
    'alert_codes', to_jsonb(n.alert_codes),
    'subscriptions', v_subs
  );
end;
$$;
