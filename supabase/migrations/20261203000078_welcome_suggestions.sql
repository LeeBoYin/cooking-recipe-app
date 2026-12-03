-- 2-04b 歡迎新朋友與可能認識的人（02 G、I；05 Post、好友與封鎖；16 第三～五節）
--   1. posts 多一種 member_joined（歡迎卡片）、friendships.via 多一個 suggestion
--   2. 歡迎卡片：can_view_post、建立（complete_google_signup）、新朋友拿掉（hide_welcome_post）、帳號刪除時一起刪
--   3. 兩張新表（按 ×、被刪除的邀請）：App 完全讀不到
--   4. 直接送好友邀請：和好友連結共用 private.request_friend；可能認識的人；按 ×；拒絕時記一筆
--   5. feed_page 多一欄 member_joined

---------------------------------------------------------------------------
-- 1. posts.kind、friendships.via
---------------------------------------------------------------------------

alter table public.friendships drop constraint friendships_via_check;
alter table public.friendships
  add constraint friendships_via_check check (via in ('invite', 'friend_link', 'suggestion'));

alter table public.posts drop constraint posts_kind_check;
alter table public.posts
  add constraint posts_kind_check check (kind in ('cook', 'wish', 'member_joined'));

-- 歡迎卡片沒有本體：ID 用新朋友的使用者 ID（不是 UUID v7）；紀錄與想做仍要 UUID v7
alter table public.posts drop constraint posts_id_check;
alter table public.posts
  add constraint posts_id_check check (kind = 'member_joined' or private.is_uuid_v7(id));

---------------------------------------------------------------------------
-- 2. 歡迎卡片
---------------------------------------------------------------------------

-- 看得到歡迎卡片的人：新朋友、邀請者、邀請者的朋友；和新朋友或邀請者任一方有封鎖的人除外。
-- 其他種類照原來的規則
create or replace function private.can_view_post(p_viewer uuid, p_post_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_viewer is not null and exists (
    select 1 from public.posts p
    where p.id = p_post_id
      and (
        (p.kind = 'cook' and private.can_view_cook(p_viewer, p.id))
        or (p.kind = 'wish' and exists (
          select 1 from public.wishes w
          where w.id = p.id
            and (
              w.user_id = p_viewer
              or (
                w.shared_to_feed
                and w.deleted_at is null
                and not private.is_blocked(p_viewer, w.user_id)
                and private.is_friend(p_viewer, w.user_id)
              )
            )
        ))
        or (
          p.kind = 'member_joined'
          and p.deleted_at is null
          and p.visibility = 'friends'
          and p.author_id is not null
          and p.venue_user_id is not null
          and not private.is_blocked(p_viewer, p.author_id)
          and not private.is_blocked(p_viewer, p.venue_user_id)
          and (
            p_viewer in (p.author_id, p.venue_user_id)
            or private.is_friend(p_viewer, p.venue_user_id)
          )
        )
      )
  );
$$;

-- 建立歡迎卡片：作者是新朋友、場地是邀請者；只在加入的那一刻建一次
create function private.create_welcome_post(p_new_user uuid, p_inviter uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.posts (id, kind, author_id, venue_user_id, visibility, published_at)
  values (p_new_user, 'member_joined', p_new_user, p_inviter, 'friends', now())
  on conflict (id) do nothing;
$$;
revoke execute on function private.create_welcome_post(uuid, uuid) from public, anon, authenticated;

-- 新朋友的帳號被刪除時，歡迎卡片一起刪（留言、反應、通知跟著 post_id 的外鍵刪掉）。
-- posts.author_id 是 on delete set null，不會自己消失，所以掛在註冊資料上
create function private.delete_welcome_post_with_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.posts p where p.id = old.user_id and p.kind = 'member_joined';
  return old;
end;
$$;
revoke execute on function private.delete_welcome_post_with_user() from public, anon, authenticated;

create trigger delete_welcome_post after delete on public.user_profiles
  for each row execute function private.delete_welcome_post_with_user();

-- 註冊完成：多一步建立歡迎卡片（邀請者沒有要成為好友時不建）
create or replace function public.complete_google_signup(
  p_token text,
  p_display_name text default '我',
  p_timezone text default 'Asia/Taipei'
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_user auth.users;
  v_invite public.invites;
begin
  if v_uid is null then
    raise exception 'unauthenticated' using errcode = '42501';
  end if;

  if exists (select 1 from public.user_profiles p where p.user_id = v_uid) then
    return;
  end if;

  select * into v_user from auth.users u where u.id = v_uid;
  if not found
     or coalesce(v_user.raw_app_meta_data -> 'providers', '[]'::jsonb) ? 'google' is not true
     or v_user.email_confirmed_at is null then
    raise exception 'not_google_user' using errcode = '42501';
  end if;

  select * into v_invite from public.invites i
    where i.token_hash = private.hash_invite_token(coalesce(p_token, ''))
      and i.status = 'pending' and i.expires_at > now()
    for update;
  if not found then
    raise exception 'invite_not_usable' using errcode = 'P0001';
  end if;

  update public.invites i
    set status = 'accepted', accepted_at = now(), accepted_user_id = v_uid, accepted_via = 'google',
        code_hash = null, code_expires_at = null
    where i.id = v_invite.id;

  perform public.setup_new_user(v_uid, p_display_name, p_timezone);
  update public.user_profiles set invite_id = v_invite.id where user_id = v_uid;
  update public.entitlements set plan = v_invite.plan where user_id = v_uid;

  if v_invite.befriend_inviter
     and private.befriend_from_invite(v_invite.invited_by, v_uid) then
    perform private.create_welcome_post(v_uid, v_invite.invited_by);
  end if;
end;
$$;

-- 新朋友自己拿掉歡迎卡片：整筆刪除，留言、反應、通知跟著刪。不是自己的（或沒有）回 not_found
create function public.hide_welcome_post(p_post_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
begin
  delete from public.posts p
    where p.id = p_post_id and p.kind = 'member_joined' and p.author_id = v_user;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
end;
$$;

---------------------------------------------------------------------------
-- 3. 兩張新表：App 讀不到，寫入與判斷都在函式裡（沒有人會知道自己被按了 × 或被刪除邀請）
---------------------------------------------------------------------------

create table public.friend_suggestion_dismissals (
  user_id uuid not null references auth.users (id) on delete cascade,
  dismissed_user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, dismissed_user_id),
  check (user_id <> dismissed_user_id)
);

create table public.friend_request_declines (
  requester_id uuid not null references auth.users (id) on delete cascade,
  target_id uuid not null references auth.users (id) on delete cascade,
  declined_at timestamptz not null default now(),
  primary key (requester_id, target_id),
  check (requester_id <> target_id)
);

alter table public.friend_suggestion_dismissals enable row level security;
alter table public.friend_request_declines enable row level security;
revoke all on public.friend_suggestion_dismissals, public.friend_request_declines
  from anon, authenticated, service_role;

---------------------------------------------------------------------------
-- 4. 直接送好友邀請、可能認識的人
---------------------------------------------------------------------------

-- 送出好友邀請的共用部分（好友連結與直接送）：呼叫的人先確認過對方存在、沒有封鎖。
-- 回傳 self、already_friends、already_requested、befriended（對方已經邀請過我，直接成為好友）、requested
create function private.request_friend(p_requester uuid, p_target uuid, p_via text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status text;
  v_requested_by uuid;
begin
  if p_requester = p_target then
    return 'self';
  end if;
  select f.status, f.requested_by into v_status, v_requested_by from public.friendships f
    where f.user_low_id = least(p_requester, p_target) and f.user_high_id = greatest(p_requester, p_target)
    for update;
  if v_status = 'accepted' then
    return 'already_friends';
  elsif v_status = 'pending' and v_requested_by = p_requester then
    return 'already_requested';
  elsif v_status = 'pending' then
    update public.friendships f set status = 'accepted', accepted_at = now()
      where f.user_low_id = least(p_requester, p_target) and f.user_high_id = greatest(p_requester, p_target);
    return 'befriended';
  end if;
  insert into public.friendships (user_low_id, user_high_id, status, requested_by, via)
    values (least(p_requester, p_target), greatest(p_requester, p_target), 'pending', p_requester, p_via);
  -- 同一個人再送一次（對方刪掉之後）：只留最新一則通知
  delete from public.notifications n
    where n.user_id = p_target and n.type = 'friend_request' and n.actor_ids = array[p_requester];
  insert into public.notifications (user_id, type, actor_ids) values (p_target, 'friend_request', array[p_requester]);
  return 'requested';
end;
$$;
revoke execute on function private.request_friend(uuid, uuid, text) from public, anon, authenticated;

-- 好友連結改用共用的部分，結果代碼不變
create or replace function public.accept_friend_link(p_token text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
  v_owner uuid;
begin
  select l.user_id into v_owner from public.friend_links l
    join public.user_profiles p on p.user_id = l.user_id
    where l.token = coalesce(p_token, '') and p.status = 'active';
  if v_owner is null or private.is_blocked(v_user, v_owner) then
    return 'invalid';
  end if;
  return private.request_friend(v_user, v_owner, 'friend_link');
end;
$$;

-- 對朋友的朋友直接送好友邀請。結果代碼和 accept_friend_link 一樣，多一個 too_many_pending：
--   invalid：對方不存在、停用、有封鎖，或不是朋友的朋友（已經邀請過我的人不受「朋友的朋友」限制）
--   requested：送出了；但 30 天內被對方刪除過時什麼都不做（畫面照常顯示「已送出」，不讓人知道被拒絕）
--   too_many_pending：自己送出、還沒被確認的邀請已經 20 個
create function public.send_friend_request(p_user_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
  v_status text;
  v_requested_by uuid;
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
  if exists (
    select 1 from public.friend_request_declines d
    where d.requester_id = v_user and d.target_id = p_user_id and d.declined_at > now() - interval '30 days'
  ) then
    return 'requested';
  end if;
  if (select count(*) from public.friendships f where f.requested_by = v_user and f.status = 'pending') >= 20 then
    return 'too_many_pending';
  end if;
  return private.request_friend(v_user, p_user_id, 'suggestion');
end;
$$;

-- 「可能認識的人」按 ×：之後不再列出；重複按、對方不存在都不會出錯
create function public.dismiss_friend_suggestion(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
begin
  if p_user_id is null or p_user_id = v_user
     or not exists (select 1 from auth.users u where u.id = p_user_id) then
    return;
  end if;
  insert into public.friend_suggestion_dismissals (user_id, dismissed_user_id)
    values (v_user, p_user_id)
    on conflict (user_id, dismissed_user_id) do nothing;
end;
$$;

-- 可能認識的人：朋友的朋友，扣掉已經是好友、有還沒確認的邀請（任一方送的）、有封鎖、按過 ×、
-- 30 天內我送的邀請被對方刪除過、還沒註冊完成或停用的人。共同好友多的在前，最多 10 位。
-- 只給最多兩位共同好友的暱稱，再多就是 more_mutuals（畫面寫「等人」），不回傳人數
create function public.friend_suggestions()
returns table (user_id uuid, display_name text, mutual_names text[], more_mutuals boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
begin
  return query
  with pairs as (
    select mf.friend_id as mutual_id,
           case when f.user_low_id = mf.friend_id then f.user_high_id else f.user_low_id end as cand_id
    from private.friend_ids(v_user) mf(friend_id)
    join public.friendships f
      on f.status = 'accepted' and mf.friend_id in (f.user_low_id, f.user_high_id)
  ),
  cand as (
    select p.cand_id, p.mutual_id, mi.display_name as mutual_name
    from pairs p
    join public.user_identities mi on mi.user_id = p.mutual_id
    where p.cand_id <> v_user
      and not exists (
        select 1 from public.friendships f
        where f.user_low_id = least(v_user, p.cand_id) and f.user_high_id = greatest(v_user, p.cand_id)
      )
      and not private.is_blocked(v_user, p.cand_id)
      and not exists (
        select 1 from public.friend_suggestion_dismissals d
        where d.user_id = v_user and d.dismissed_user_id = p.cand_id
      )
      and not exists (
        select 1 from public.friend_request_declines d
        where d.requester_id = v_user and d.target_id = p.cand_id and d.declined_at > now() - interval '30 days'
      )
      and exists (select 1 from public.user_profiles up where up.user_id = p.cand_id and up.status = 'active')
  ),
  grouped as (
    select c.cand_id,
           count(*) as n,
           (array_agg(c.mutual_name order by c.mutual_name, c.mutual_id))[1:2] as names
    from cand c
    group by c.cand_id
  )
  select g.cand_id, ci.display_name, g.names, g.n > 2
  from grouped g
  join public.user_identities ci on ci.user_id = g.cand_id
  order by g.n desc, g.cand_id
  limit 10;
end;
$$;

-- 確認或拒絕收到的好友邀請：拒絕時，直接送的邀請（via = 'suggestion'）記一筆，30 天內對方再送不通知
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
  if v_row.via = 'suggestion' then
    insert into public.friend_request_declines (requester_id, target_id)
      values (v_row.requested_by, v_user)
      on conflict (requester_id, target_id) do update set declined_at = now();
  end if;
  return 'declined';
end;
$$;

---------------------------------------------------------------------------
-- 5. feed_page：多一欄 member_joined（回傳欄位變了，要先刪掉再建）
---------------------------------------------------------------------------

drop function public.feed_page(timestamptz, uuid, integer);

create function public.feed_page(
  p_before_published_at timestamptz default null,
  p_before_id uuid default null,
  p_limit integer default 20
)
returns table (
  post_id uuid,
  kind text,
  author_id uuid,
  author_name text,
  published_at timestamptz,
  has_more boolean,
  cook jsonb,
  wish jsonb,
  member_joined jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
  v_limit integer := least(greatest(coalesce(p_limit, 20), 1), 50);
begin
  if (p_before_published_at is null) <> (p_before_id is null) then
    raise exception 'invalid_cursor' using errcode = '22023';
  end if;

  return query
  with unmuted as materialized (
    select f.friend_id
    from private.friend_ids(v_user) f(friend_id)
    where not exists (
      select 1 from public.friend_preferences fp
      where fp.user_id = v_user and fp.friend_id = f.friend_id and fp.mute_feed
    )
  ),
  muted as materialized (
    select fp.friend_id from public.friend_preferences fp where fp.user_id = v_user and fp.mute_feed
  ),
  -- 候選：自己的動態（紀錄含只有自己看的；想做只有分享出去的）、不看動態以外的朋友作為作者或場地的動態
  cand as materialized (
    select p.id, p.kind, p.author_id, p.published_at, p.dish_id
    from public.posts p
    where p.deleted_at is null
      and (p_before_published_at is null or (p.published_at, p.id) < (p_before_published_at, p_before_id))
      and (
        (p.author_id = v_user and (p.kind = 'cook' or p.visibility = 'friends'))
        or (
          p.visibility = 'friends'
          and p.author_id is distinct from v_user
          and not exists (select 1 from muted m where m.friend_id = p.author_id)
          and (
            p.author_id in (select friend_id from unmuted)
            or p.venue_user_id in (select friend_id from unmuted)
            or p.venue_user_id = v_user
          )
        )
      )
    order by p.published_at desc, p.id desc
  ),
  visible as materialized (
    select c.*
    from cand c
    where private.can_view_post(v_user, c.id)
    order by c.published_at desc, c.id desc
    limit v_limit + 1
  ),
  page as materialized (
    select v.*, (row_number() over (order by v.published_at desc, v.id desc)) > v_limit as is_extra
    from visible v
  ),
  -- 和我有關：同一道菜（我做過或想做）、參考了同一個祖先
  my_dishes as (
    select vv.dish_id from public.versions vv where vv.user_id = v_user and vv.dish_id is not null
    union
    select w.dish_id from public.wishes w where w.user_id = v_user and w.deleted_at is null and w.dish_id is not null
  ),
  my_ancestors as (
    select cs.ancestor_id
    from public.cook_sources cs join public.cooks c on c.id = cs.cook_id
    where c.user_id = v_user and cs.ancestor_id is not null and c.deleted_at is null
    union
    select w.ancestor_id from public.wishes w where w.user_id = v_user and w.deleted_at is null and w.ancestor_id is not null
  ),
  ranked as (
    select
      pg.id, pg.kind, pg.author_id, pg.published_at, pg.is_extra,
      (pg.published_at at time zone 'Asia/Taipei')::date as day,
      -- 同一個人同一天連發：第三筆起往下排
      (row_number() over (
        partition by pg.author_id, (pg.published_at at time zone 'Asia/Taipei')::date
        order by pg.published_at, pg.id
      )) > 2 as demoted,
      pg.author_id is distinct from v_user and (
        pg.dish_id in (select md.dish_id from my_dishes md)
        or exists (
          select 1 from public.cook_sources cs
          where pg.kind = 'cook' and cs.cook_id = pg.id and cs.ancestor_id in (select ma.ancestor_id from my_ancestors ma)
        )
        or exists (
          select 1 from public.wishes w
          where pg.kind = 'wish' and w.id = pg.id and w.ancestor_id in (select ma.ancestor_id from my_ancestors ma)
        )
      ) as related
    from page pg
    where not pg.is_extra
  )
  select
    r.id,
    r.kind,
    r.author_id,
    i.display_name,
    r.published_at,
    exists (select 1 from page x where x.is_extra),
    case when r.kind = 'cook' then (
      select jsonb_build_object(
        'title', c.title,
        'subtitle', c.subtitle,
        'body', c.body,
        'cooked_on', c.cooked_on,
        'visibility', c.visibility,
        'photos', coalesce((
          select jsonb_agg(jsonb_build_object('thumb_path', ph.thumb_path, 'feed_path', ph.feed_path) order by ph.sort_order)
          from public.photos ph where ph.owner_type = 'cook' and ph.owner_id = c.id
        ), '[]'::jsonb)
      )
      from public.cooks c where c.id = r.id
    ) end,
    case when r.kind = 'wish' then (
      select jsonb_build_object(
        'title', w.title,
        'ancestor', case when a.id is null then null else to_jsonb(a) end
      )
      from public.wishes w left join public.ancestors a on a.id = w.ancestor_id where w.id = r.id
    ) end,
    -- 歡迎卡片：邀請者，以及看的人和新朋友的關係（還不是好友時卡片上多一個「加好友」）
    case when r.kind = 'member_joined' then (
      select jsonb_build_object(
        'inviter_id', mp.venue_user_id,
        'inviter_name', ii.display_name,
        'relation', case
          when r.author_id = v_user then 'self'
          when private.is_friend(v_user, r.author_id) then 'friend'
          else coalesce((
            select case when f.requested_by = v_user then 'pending_sent' else 'pending_received' end
            from public.friendships f
            where f.user_low_id = least(v_user, r.author_id) and f.user_high_id = greatest(v_user, r.author_id)
          ), 'none')
        end
      )
      from public.posts mp
      left join public.user_identities ii on ii.user_id = mp.venue_user_id
      where mp.id = r.id
    ) end
  from ranked r
  left join public.user_identities i on i.user_id = r.author_id
  order by r.day desc, r.demoted, r.related desc, r.published_at desc, r.id desc;
end;
$$;

revoke execute on function public.feed_page(timestamptz, uuid, integer) from public, anon, service_role;
grant execute on function public.feed_page(timestamptz, uuid, integer) to authenticated;

---------------------------------------------------------------------------
-- 權限：只給登入的人
---------------------------------------------------------------------------

revoke execute on function
  public.hide_welcome_post(uuid),
  public.send_friend_request(uuid),
  public.dismiss_friend_suggestion(uuid),
  public.friend_suggestions()
  from public, anon, service_role;

grant execute on function
  public.hide_welcome_post(uuid),
  public.send_friend_request(uuid),
  public.dismiss_friend_suggestion(uuid),
  public.friend_suggestions()
  to authenticated;

---------------------------------------------------------------------------
-- 產品事件白名單：加上 friend.suggestion_dismissed、welcome.hidden（和 packages/core 一致，有測試比對）
---------------------------------------------------------------------------

create or replace function private.product_event_names()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['app.open', 'screen.view', 'cook.start', 'cook.photos_picked', 'cook.publish', 'cook.abandon', 'cook.draft_saved', 'cook.draft_published', 'cook.edited', 'cook.starred', 'cook.deleted', 'cook.restored', 'version.branched', 'link.pasted', 'share_in.received', 'wish.add', 'wish.cooked', 'wish.deleted', 'friend.added', 'friend.muted', 'friend.removed', 'friend.blocked', 'friend.suggestion_dismissed', 'welcome.hidden', 'feed.end_reached', 'feed.new_loaded', 'onboarding.step', 'settings.changed', 'error']
$$;
