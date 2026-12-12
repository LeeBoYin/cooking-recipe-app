-- 送出的好友邀請（02 I）：「我」的好友區塊列出還在等待回覆的人。
-- 邀請被刪除、或後端照常回「已送出」但沒有真的建立時，也要繼續列 30 天，不然看得出被拒絕或被擋。

create table public.friend_request_waiting (
  requester_id uuid not null references auth.users (id) on delete cascade,
  target_id uuid not null references auth.users (id) on delete cascade,
  requested_at timestamptz not null default now(),
  expires_at timestamptz not null,
  primary key (requester_id, target_id),
  check (requester_id <> target_id)
);
-- 只在函式裡讀寫
alter table public.friend_request_waiting enable row level security;
revoke all on public.friend_request_waiting from anon, authenticated, service_role;

create function private.keep_waiting(p_requester uuid, p_target uuid, p_expires_at timestamptz)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.friend_request_waiting as w (requester_id, target_id, requested_at, expires_at)
    values (p_requester, p_target, now(), p_expires_at)
    on conflict (requester_id, target_id) do update
      set requested_at = excluded.requested_at, expires_at = excluded.expires_at
      where w.expires_at <= now();
$$;
revoke execute on function private.keep_waiting(uuid, uuid, timestamptz) from public, anon, authenticated;

-- 成為好友、對方反過來邀請我、封鎖：就不用再等了
create function private.clear_friend_request_waiting()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_table_name = 'blocks' then
    delete from public.friend_request_waiting w
      where (w.requester_id = new.user_id and w.target_id = new.blocked_user_id)
         or (w.requester_id = new.blocked_user_id and w.target_id = new.user_id);
  elsif new.status = 'accepted' then
    delete from public.friend_request_waiting w
      where (w.requester_id = new.user_low_id and w.target_id = new.user_high_id)
         or (w.requester_id = new.user_high_id and w.target_id = new.user_low_id);
  else
    delete from public.friend_request_waiting w
      where w.target_id = new.requested_by
        and w.requester_id = case when new.requested_by = new.user_low_id then new.user_high_id else new.user_low_id end;
  end if;
  return null;
end;
$$;
revoke execute on function private.clear_friend_request_waiting() from public, anon, authenticated;

create trigger clear_friend_request_waiting after insert or update of status on public.friendships
  for each row execute function private.clear_friend_request_waiting();
create trigger clear_friend_request_waiting after insert on public.blocks
  for each row execute function private.clear_friend_request_waiting();

create or replace function public.respond_friend_request(p_friendship_id uuid, p_accept boolean)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
  v_row public.friendships;
begin
  if p_accept is null then
    raise exception 'invalid_argument' using errcode = '22023';
  end if;
  select * into v_row from public.friendships f
    where f.id = p_friendship_id and f.status = 'pending'
      and f.requested_by <> v_user and v_user in (f.user_low_id, f.user_high_id)
    for update;
  if not found or private.is_blocked(v_user, v_row.requested_by) then
    return 'gone';
  end if;
  if p_accept then
    update public.friendships f set status = 'accepted', accepted_at = now() where f.id = v_row.id;
    return 'accepted';
  end if;
  delete from public.friendships f where f.id = v_row.id;
  -- 不讓送的人知道被刪除：他的「送出的邀請」再顯示 30 天
  insert into public.friend_request_waiting (requester_id, target_id, requested_at, expires_at)
    values (v_row.requested_by, v_user, v_row.created_at, now() + interval '30 days')
    on conflict (requester_id, target_id) do update
      set requested_at = excluded.requested_at, expires_at = excluded.expires_at;
  if v_row.via = 'suggestion' then
    insert into public.friend_request_declines (requester_id, target_id)
      values (v_row.requested_by, v_user)
      on conflict (requester_id, target_id) do update set declined_at = now();
  end if;
  return 'declined';
end;
$$;

create or replace function public.send_friend_request(p_user_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
  v_status text;
  v_requested_by uuid;
  v_declined_at timestamptz;
begin
  if p_user_id = v_user then
    return 'self';
  end if;
  if p_user_id is null
     or private.is_blocked(v_user, p_user_id)
     or not exists (select 1 from public.user_profiles p where p.user_id = p_user_id and p.status = 'active') then
    return 'invalid';
  end if;

  select f.status, f.requested_by into v_status, v_requested_by from public.friendships f
    where f.user_low_id = least(v_user, p_user_id) and f.user_high_id = greatest(v_user, p_user_id);
  -- 已經是好友、已經送出過、對方已經邀請過我：照共用的流程
  if v_status = 'accepted' or (v_status = 'pending' and v_requested_by is distinct from v_user) then
    return private.request_friend(v_user, p_user_id, 'suggestion');
  elsif v_status = 'pending' then
    return 'already_requested';
  end if;

  if not private.is_friend_of_friend(v_user, p_user_id) then
    return 'invalid';
  end if;
  -- 對方不想透過「可能認識的人」被加：照常回「已送出」，不讓人知道被擋
  if not coalesce((select s.suggest_me from public.user_settings s where s.user_id = p_user_id), true) then
    perform private.keep_waiting(v_user, p_user_id, now() + interval '30 days');
    return 'requested';
  end if;
  select d.declined_at into v_declined_at from public.friend_request_declines d
    where d.requester_id = v_user and d.target_id = p_user_id and d.declined_at > now() - interval '30 days';
  if found then
    perform private.keep_waiting(v_user, p_user_id, v_declined_at + interval '30 days');
    return 'requested';
  end if;
  if (select count(*) from public.friendships f where f.requested_by = v_user and f.status = 'pending') >= 20 then
    return 'too_many_pending';
  end if;
  return private.request_friend(v_user, p_user_id, 'suggestion');
end;
$$;

-- 送出的邀請：真的還在等的，加上要繼續顯示的；新的在前
create function public.my_sent_friend_requests()
returns table (user_id uuid, display_name text, created_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
begin
  return query
  select t.other_id, i.display_name, t.requested_at
  from (
    select distinct on (x.other_id) x.other_id, x.requested_at
    from (
      select case when f.user_low_id = v_user then f.user_high_id else f.user_low_id end as other_id,
             f.created_at as requested_at, 0 as source
        from public.friendships f
        where f.status = 'pending' and f.requested_by = v_user
      union all
      select w.target_id, w.requested_at, 1
        from public.friend_request_waiting w
        where w.requester_id = v_user and w.expires_at > now()
    ) x
    order by x.other_id, x.source
  ) t
  join public.user_identities i on i.user_id = t.other_id
  where not private.is_blocked(v_user, t.other_id)
  order by t.requested_at desc, t.other_id;
end;
$$;
revoke execute on function public.my_sent_friend_requests() from public, anon;
grant execute on function public.my_sent_friend_requests() to authenticated;

-- 清單上的頭像要和等待中時一樣看得到
create or replace function private.can_see_identity(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.identity_level((select auth.uid()), p_user_id) <> 'anonymous'
    or (
      not private.is_blocked((select auth.uid()), p_user_id)
      and (
        exists (
          select 1 from public.comments cm
          where cm.user_id = p_user_id and cm.deleted_at is null
            and private.can_view_post((select auth.uid()), cm.post_id)
        )
        or exists (
          select 1 from public.friendships f
          where f.status = 'pending'
            and f.user_low_id = least((select auth.uid()), p_user_id)
            and f.user_high_id = greatest((select auth.uid()), p_user_id)
        )
        or exists (
          select 1 from public.friend_request_waiting w
          where w.requester_id = (select auth.uid()) and w.target_id = p_user_id and w.expires_at > now()
        )
      )
    );
$$;
