-- 反應通知的推播延遲幾分鐘再送，帶這段時間累積的 emoji（02 K、16）
-- 1. app_config.reaction_push_delay_minutes：延遲分鐘數（預設 1）
-- 2. notifications.push_due_at：還在等著推播的通知，預計幾點送（null 是沒有在等）
-- 3. private.notification_reaction_kinds：通知裡那幾位現在按了哪些種反應；my_notifications 與 push_prepare 共用
-- 4. dispatch_push：反應通知只記 push_due_at，其他類型照舊立刻推；private.dispatch_due_pushes 由 pg_cron 每分鐘送到期的
-- 5. push_prepare 多回傳 reaction_kinds，反應通知全取消了就不推
-- 只加欄位與函式，不動現有資料；舊版 App 與舊版 push 函式照名字取欄位，不受影響。

---------------------------------------------------------------------------
-- 1. 資料表與設定
---------------------------------------------------------------------------

alter table public.app_config
  add column reaction_push_delay_minutes integer not null default 1
    check (reaction_push_delay_minutes between 1 and 60);

alter table public.notifications add column push_due_at timestamptz;
create index notifications_push_due on public.notifications (push_due_at) where push_due_at is not null;

---------------------------------------------------------------------------
-- 2. 反應種類：通知裡 actor_ids 那幾位現在對這則動態按了哪些種（取聯集、依代碼排序）；被封鎖的人不算
---------------------------------------------------------------------------

create function private.notification_reaction_kinds(p_viewer uuid, p_post_id uuid, p_actor_ids uuid[])
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select array_agg(distinct r.kind order by r.kind)
    from public.reactions r
    where r.post_id = p_post_id
      and r.user_id = any (p_actor_ids)
      and not private.is_blocked(p_viewer, r.user_id)
  ), '{}');
$$;
revoke execute on function private.notification_reaction_kinds(uuid, uuid, uuid[]) from public, anon, authenticated, service_role;

drop function public.my_notifications(timestamptz, uuid, integer);

create function public.my_notifications(
  p_before_updated_at timestamptz default null,
  p_before_id uuid default null,
  p_limit integer default 30
)
returns table (
  id uuid,
  type text,
  actor_names text[],
  actor_count integer,
  item_count integer,
  post_id uuid,
  post_kind text,
  post_title text,
  target_cook_id uuid,
  read_at timestamptz,
  updated_at timestamptz,
  reaction_kinds text[]
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
  v_limit integer := least(greatest(coalesce(p_limit, 30), 1), 50);
begin
  return query
  select
    n.id, n.type,
    coalesce((
      select array_agg(i.display_name order by a.ord)
      from unnest(n.actor_ids) with ordinality as a(uid, ord)
      join public.user_identities i on i.user_id = a.uid
      where not private.is_blocked(v_user, a.uid) and private.can_see_identity(a.uid)
    ), '{}'),
    n.actor_count, n.item_count, n.post_id, p.kind,
    case when n.post_id is null then null else coalesce(ck.title, w.title) end,
    n.target_cook_id,
    n.read_at, n.updated_at,
    case when n.type = 'reaction' and n.post_id is not null
      then private.notification_reaction_kinds(v_user, n.post_id, n.actor_ids) end
  from private.visible_notifications(v_user) n
  left join public.posts p on p.id = n.post_id
  left join public.cooks ck on ck.id = n.post_id and p.kind = 'cook'
  left join public.wishes w on w.id = n.post_id and p.kind = 'wish'
  where p_before_updated_at is null
     or (n.updated_at, n.id) < (p_before_updated_at, coalesce(p_before_id, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid))
  order by n.updated_at desc, n.id desc
  limit v_limit;
end;
$$;

revoke execute on function public.my_notifications(timestamptz, uuid, integer) from public, anon, service_role;
grant execute on function public.my_notifications(timestamptz, uuid, integer) to authenticated;

---------------------------------------------------------------------------
-- 3. 派發：立刻推（其他類型）與延遲推（反應）
---------------------------------------------------------------------------

-- 叫 push 函式送一則通知。沒設 Vault 或任何錯誤都不往外丟。
create function private.send_push_request(p_notification_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text;
  v_token text;
begin
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'push_url';
  select decrypted_secret into v_token from vault.decrypted_secrets where name = 'background_jobs_token';
  if v_url is null or v_token is null then
    return;
  end if;
  perform net.http_post(
    url := v_url,
    headers := jsonb_build_object('content-type', 'application/json', 'authorization', 'Bearer ' || v_token),
    body := jsonb_build_object('notification_id', p_notification_id),
    timeout_milliseconds := 10000
  );
exception when others then
  null;
end;
$$;
revoke execute on function private.send_push_request(uuid) from public, anon, authenticated, service_role;

-- 反應通知只記「預計幾點送」，由 dispatch_due_pushes 送；其他類型立刻送。
-- 任何錯誤都不影響通知本身的建立。
create or replace function private.dispatch_push()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.push_subscriptions s where s.user_id = new.user_id) then
    return null;
  end if;
  begin
    if new.type = 'reaction' then
      update public.notifications n
      set push_due_at = now() + make_interval(mins => coalesce((select c.reaction_push_delay_minutes from public.app_config c), 1))
      where n.id = new.id;
    else
      perform private.send_push_request(new.id);
    end if;
  exception when others then
    null;
  end;
  return null;
end;
$$;

-- 每分鐘送到期的反應推播：先把 push_due_at 清掉（認領，不會重複送），再逐則叫 push 函式。
-- 太久沒送的（超過 1 小時：Vault 沒設、排程停過）不補送，避免送出過期的推播。
create function private.dispatch_due_pushes()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ids uuid[];
  v_id uuid;
begin
  update public.notifications n set push_due_at = null where n.push_due_at < now() - interval '1 hour';
  with claimed as (
    update public.notifications n set push_due_at = null
    where n.push_due_at <= now()
    returning n.id
  )
  select coalesce(array_agg(c.id), '{}') into v_ids from claimed c;
  foreach v_id in array v_ids loop
    perform private.send_push_request(v_id);
  end loop;
end;
$$;
revoke execute on function private.dispatch_due_pushes() from public, anon, authenticated, service_role;

select cron.schedule('reaction-push', '* * * * *', $$select private.dispatch_due_pushes()$$);

---------------------------------------------------------------------------
-- 4. push_prepare：多回傳 reaction_kinds；反應通知全取消了就不推
---------------------------------------------------------------------------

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
  from public.push_subscriptions s where s.user_id = n.user_id;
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
    'subscriptions', v_subs
  );
end;
$$;
