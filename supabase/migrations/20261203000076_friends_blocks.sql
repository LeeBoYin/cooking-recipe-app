-- 2-03 好友與封鎖（02 I、16 第五節〈社群〉）：
-- 好友清單與好友邀請（收到的）、不看動態、移除好友、封鎖與封鎖清單。
-- 資料表 friendships、friend_preferences、blocks 在 2-01 建好（App 只能讀），寫入一律經這裡的函式。
-- 好友連結的函式在檔案後半。

---------------------------------------------------------------------------
-- 1. 還沒接受的好友邀請：兩邊看得到對方的暱稱與頭像
---------------------------------------------------------------------------

-- 暱稱、頭像、自我介紹：identity_level 不是 anonymous 的人；
-- 或在看的人看得到的動態底下留言的人；
-- 或和看的人之間有一筆還沒接受的好友邀請（收到邀請的人要知道是誰、才有辦法確認；送出的人本來就在好友連結上看過）。
-- 互相封鎖一律看不到。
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
      )
    );
$$;

---------------------------------------------------------------------------
-- 2. 好友清單、收到的好友邀請、封鎖清單
---------------------------------------------------------------------------

-- 好友清單：頭像用 friend_id 另外讀；最近做的一道菜是好友最新一筆我看得到的已發佈紀錄的菜名
-- （不給日期與次數：不顯示下廚頻率）。新加的好友在前面。
create function public.my_friends()
returns table (friend_id uuid, display_name text, muted boolean, latest_cook_title text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
begin
  return query
  select
    fr.friend_id,
    i.display_name,
    coalesce(p.mute_feed, false),
    lc.title
  from (
    select case when f.user_low_id = v_user then f.user_high_id else f.user_low_id end as friend_id,
           f.accepted_at
    from public.friendships f
    where f.status = 'accepted' and v_user in (f.user_low_id, f.user_high_id)
  ) fr
  join public.user_identities i on i.user_id = fr.friend_id
  left join public.friend_preferences p on p.user_id = v_user and p.friend_id = fr.friend_id
  left join lateral (
    select c.title
    from public.cooks c
    where c.user_id = fr.friend_id and private.can_view_cook(v_user, c.id)
    order by c.published_at desc, c.id desc
    limit 1
  ) lc on true
  order by fr.accepted_at desc, fr.friend_id;
end;
$$;

-- 收到的好友邀請（還沒確認的）：對方是誰；沒有封鎖時才列
create function public.my_friend_requests()
returns table (friendship_id uuid, user_id uuid, display_name text, created_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
begin
  return query
  select f.id, f.requested_by, i.display_name, f.created_at
  from public.friendships f
  join public.user_identities i on i.user_id = f.requested_by
  where f.status = 'pending'
    and f.requested_by <> v_user
    and v_user in (f.user_low_id, f.user_high_id)
    and not private.is_blocked(v_user, f.requested_by)
  order by f.created_at desc, f.id desc;
end;
$$;

-- 封鎖清單：封鎖的人看不到被封鎖的人的公開身分（互相匿名），所以名字由這個函式給
create function public.my_blocks()
returns table (blocked_user_id uuid, display_name text, created_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
begin
  return query
  select b.blocked_user_id, i.display_name, b.created_at
  from public.blocks b
  join public.user_identities i on i.user_id = b.blocked_user_id
  where b.user_id = v_user
  order by b.created_at desc, b.blocked_user_id;
end;
$$;

---------------------------------------------------------------------------
-- 3. 不看動態、移除好友
---------------------------------------------------------------------------

-- 不看動態：仍是好友，只是不出現在我的動態；對方不會知道。只能對已經是好友的人設
create function public.set_friend_muted(p_friend_id uuid, p_muted boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
begin
  if p_muted is null then
    raise exception 'invalid_argument' using errcode = '22023';
  end if;
  if not private.is_friend(v_user, p_friend_id) then
    raise exception 'not_friends' using errcode = 'P0002';
  end if;
  insert into public.friend_preferences (user_id, friend_id, mute_feed)
    values (v_user, p_friend_id, p_muted)
    on conflict (user_id, friend_id) do update set mute_feed = excluded.mute_feed;
end;
$$;

-- 移除好友：直接刪掉那一筆，不通知；兩邊的「不看動態」設定一起清掉（之後再加好友是全新的關係）。
-- 看得到什麼由可見範圍的函式照新的關係重新判斷，不用另外處理資料
create function public.remove_friend(p_friend_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
begin
  delete from public.friendships f
    where f.status = 'accepted'
      and f.user_low_id = least(v_user, p_friend_id) and f.user_high_id = greatest(v_user, p_friend_id);
  if not found then
    raise exception 'not_friends' using errcode = 'P0002';
  end if;
  delete from public.friend_preferences p
    where (p.user_id = v_user and p.friend_id = p_friend_id)
       or (p.user_id = p_friend_id and p.friend_id = v_user);
end;
$$;

---------------------------------------------------------------------------
-- 4. 封鎖與解除封鎖
---------------------------------------------------------------------------

-- 封鎖：同一個交易刪掉兩人的好友關係（含還沒接受的）、不看動態設定與彼此的好友邀請通知；
-- 之後彼此在任何場地、留言、族譜都不再互相可見（可見範圍的函式已照 blocks 判斷），對方不能再加好友，也不會收到通知。
-- 已經封鎖了再封鎖不會出錯
create function public.block_user(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
begin
  if p_user_id is null or p_user_id = v_user then
    raise exception 'cannot_block_self' using errcode = '22023';
  end if;
  if not exists (select 1 from auth.users u where u.id = p_user_id) then
    raise exception 'user_not_found' using errcode = 'P0002';
  end if;
  delete from public.friendships f
    where f.user_low_id = least(v_user, p_user_id) and f.user_high_id = greatest(v_user, p_user_id);
  delete from public.friend_preferences p
    where (p.user_id = v_user and p.friend_id = p_user_id)
       or (p.user_id = p_user_id and p.friend_id = v_user);
  delete from public.notifications n
    where n.type = 'friend_request'
      and ((n.user_id = v_user and n.actor_ids @> array[p_user_id])
        or (n.user_id = p_user_id and n.actor_ids @> array[v_user]));
  insert into public.blocks (user_id, blocked_user_id) values (v_user, p_user_id)
    on conflict (user_id, blocked_user_id) do nothing;
end;
$$;

-- 解除封鎖：只刪封鎖，不會恢復好友關係；沒封鎖過也不會出錯
create function public.unblock_user(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
begin
  delete from public.blocks b where b.user_id = v_user and b.blocked_user_id = p_user_id;
end;
$$;

---------------------------------------------------------------------------
-- 5. 確認或拒絕收到的好友邀請
---------------------------------------------------------------------------

-- 回傳 accepted（成為好友）、declined（拒絕：直接刪掉，對方不會收到通知）、
-- gone（找不到、已經處理過、是自己送出的、有封鎖：不讓對方從結果猜出原因）
create function public.respond_friend_request(p_friendship_id uuid, p_accept boolean)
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
  return 'declined';
end;
$$;

---------------------------------------------------------------------------
-- 6. 好友連結（已經是使用者的人之間加好友）
---------------------------------------------------------------------------

-- 每人一條好友連結的 token：任何裝置都看得到同一條連結與 QR Code；重新產生時換新的、舊的立刻失效。
-- 連結只能送出好友邀請，對方還要確認，所以存 token 本身、不只存雜湊。
-- 單獨一張表，只有本人讀得到自己的那一列（朋友、陌生人、後台都讀不到）；寫入只經下面的函式
create table public.friend_links (
  user_id uuid primary key references auth.users (id) on delete cascade,
  token text not null unique check (char_length(token) >= 32),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger set_timestamps before update on public.friend_links
  for each row execute function private.set_timestamps();

alter table public.friend_links enable row level security;
revoke all on public.friend_links from anon, authenticated, service_role;
grant select on public.friend_links to authenticated;
create policy "本人讀自己的好友連結" on public.friend_links for select to authenticated
  using (user_id = (select auth.uid()));

-- 自己的好友連結 token；還沒有就產生一個
create function public.my_friend_link()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
  v_token text;
begin
  select l.token into v_token from public.friend_links l where l.user_id = v_user;
  if v_token is null then
    -- 兩個裝置同時第一次打開：後到的沿用先建立的那一條
    insert into public.friend_links (user_id, token) values (v_user, private.new_invite_token())
      on conflict (user_id) do nothing;
    select l.token into v_token from public.friend_links l where l.user_id = v_user;
  end if;
  return v_token;
end;
$$;

-- 重新產生：舊連結（包含傳出去的和印出來的 QR Code）立刻失效。已經送出、還沒確認的邀請不受影響
create function public.regenerate_friend_link()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
  v_token text := private.new_invite_token();
begin
  insert into public.friend_links (user_id, token) values (v_user, v_token)
    on conflict (user_id) do update set token = excluded.token;
  return v_token;
end;
$$;

-- 這條連結現在能做什麼：給打開連結的畫面用。
-- 回傳 result 與連結主人的暱稱（invalid 不給）：
--   invalid（連結不存在、已換新、主人停用、有封鎖：不讓人從結果猜出封鎖）、self（自己的連結）、
--   friends（已經是好友）、pending_sent（我已經送出邀請、等對方確認）、
--   pending_received（對方已經邀請過我：加好友會直接成為好友）、ok
create function public.friend_link_preview(p_token text)
returns table (result text, user_id uuid, display_name text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
  v_owner uuid;
  v_status text;
  v_requested_by uuid;
begin
  select l.user_id into v_owner from public.friend_links l
    join public.user_profiles p on p.user_id = l.user_id
    where l.token = coalesce(p_token, '') and p.status = 'active';
  if v_owner is null or private.is_blocked(v_user, v_owner) then
    return query select 'invalid'::text, null::uuid, null::text;
    return;
  end if;
  if v_owner = v_user then
    return query select 'self'::text, v_owner, i.display_name from public.user_identities i where i.user_id = v_owner;
    return;
  end if;
  select f.status, f.requested_by into v_status, v_requested_by from public.friendships f
    where f.user_low_id = least(v_user, v_owner) and f.user_high_id = greatest(v_user, v_owner);
  return query
    select case
        when v_status = 'accepted' then 'friends'
        when v_status = 'pending' and v_requested_by = v_user then 'pending_sent'
        when v_status = 'pending' then 'pending_received'
        else 'ok'
      end,
      v_owner,
      i.display_name
    from public.user_identities i where i.user_id = v_owner;
end;
$$;

-- 用好友連結加好友。回傳：
--   requested（送出邀請，通知對方，等對方確認）、befriended（對方已經邀請過我，直接成為好友）、
--   already_friends、already_requested（已經送出過）、self、invalid（和 friend_link_preview 一樣）
create function public.accept_friend_link(p_token text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
  v_owner uuid;
  v_status text;
  v_requested_by uuid;
begin
  select l.user_id into v_owner from public.friend_links l
    join public.user_profiles p on p.user_id = l.user_id
    where l.token = coalesce(p_token, '') and p.status = 'active';
  if v_owner is null or private.is_blocked(v_user, v_owner) then
    return 'invalid';
  end if;
  if v_owner = v_user then
    return 'self';
  end if;
  select f.status, f.requested_by into v_status, v_requested_by from public.friendships f
    where f.user_low_id = least(v_user, v_owner) and f.user_high_id = greatest(v_user, v_owner)
    for update;
  if v_status = 'accepted' then
    return 'already_friends';
  elsif v_status = 'pending' and v_requested_by = v_user then
    return 'already_requested';
  elsif v_status = 'pending' then
    update public.friendships f set status = 'accepted', accepted_at = now()
      where f.user_low_id = least(v_user, v_owner) and f.user_high_id = greatest(v_user, v_owner);
    return 'befriended';
  end if;
  insert into public.friendships (user_low_id, user_high_id, status, requested_by, via)
    values (least(v_user, v_owner), greatest(v_user, v_owner), 'pending', v_user, 'friend_link');
  -- 同一個人再送一次（對方刪掉之後）：只留最新一則通知
  delete from public.notifications n
    where n.user_id = v_owner and n.type = 'friend_request' and n.actor_ids = array[v_user];
  insert into public.notifications (user_id, type, actor_ids) values (v_owner, 'friend_request', array[v_user]);
  return 'requested';
end;
$$;

---------------------------------------------------------------------------
-- 權限：只給登入的人
---------------------------------------------------------------------------

revoke execute on function
  public.my_friends(),
  public.my_friend_requests(),
  public.my_blocks(),
  public.set_friend_muted(uuid, boolean),
  public.remove_friend(uuid),
  public.block_user(uuid),
  public.unblock_user(uuid),
  public.respond_friend_request(uuid, boolean),
  public.my_friend_link(),
  public.regenerate_friend_link(),
  public.friend_link_preview(text),
  public.accept_friend_link(text)
  from public, anon, service_role;

grant execute on function
  public.my_friends(),
  public.my_friend_requests(),
  public.my_blocks(),
  public.set_friend_muted(uuid, boolean),
  public.remove_friend(uuid),
  public.block_user(uuid),
  public.unblock_user(uuid),
  public.respond_friend_request(uuid, boolean),
  public.my_friend_link(),
  public.regenerate_friend_link(),
  public.friend_link_preview(text),
  public.accept_friend_link(text)
  to authenticated;

---------------------------------------------------------------------------
-- 產品事件白名單：加上好友的四個事件（和 packages/core 一致，有測試比對）
---------------------------------------------------------------------------

create or replace function private.product_event_names()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['app.open', 'screen.view', 'cook.start', 'cook.photos_picked', 'cook.publish', 'cook.abandon', 'cook.draft_saved', 'cook.draft_published', 'cook.edited', 'cook.starred', 'cook.deleted', 'cook.restored', 'version.branched', 'link.pasted', 'share_in.received', 'wish.add', 'wish.cooked', 'wish.deleted', 'friend.added', 'friend.muted', 'friend.removed', 'friend.blocked', 'onboarding.step', 'settings.changed', 'error']
$$;
