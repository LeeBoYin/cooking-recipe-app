-- 朋友第一次分享的通知（02 K、16）
-- 只新增一種通知類型和一個開關；前一版 App 不受影響（舊版通知中心這一則是空白列）。

alter table public.notifications drop constraint notifications_type_check;
alter table public.notifications add constraint notifications_type_check check (type in (
  'wish_your_cook', 'continued_your_cook', 'comment', 'comment_reply', 'thread_reply', 'reaction', 'comment_reaction',
  'invitee_joined', 'friend_request', 'try_later_your_cook', 'adopted_your_cook', 'look_invite', 'feedback_reply',
  'system_alert', 'seasonal_draft', 'join_request', 'first_share'));

alter table public.user_settings drop constraint user_settings_notify_check;
alter table public.user_settings add constraint user_settings_notify_check check (extensions.jsonb_matches_schema('{
  "type": "object",
  "required": ["schemaVersion"],
  "additionalProperties": false,
  "properties": {
    "schemaVersion": { "const": 1 },
    "wish_your_cook": { "type": "boolean" },
    "continued_your_cook": { "type": "boolean" },
    "comment": { "type": "boolean" },
    "comment_reply": { "type": "boolean" },
    "reaction": { "type": "boolean" },
    "comment_reaction": { "type": "boolean" },
    "invitee_joined": { "type": "boolean" },
    "friend_request": { "type": "boolean" },
    "try_later_your_cook": { "type": "boolean" },
    "adopted_your_cook": { "type": "boolean" },
    "look_invite": { "type": "boolean" },
    "seasonal_card": { "type": "boolean" },
    "join_request": { "type": "boolean" },
    "first_share": { "type": "boolean" }
  }
}'::json, notify));

-- 誰已經發過「第一次分享」。通知 90 天後會清掉、紀錄可以刪掉，所以另外記，一個人一輩子只通知一次
create table private.first_share_notified (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table private.first_share_notified enable row level security;
revoke all on private.first_share_notified from public, anon, authenticated, service_role;

-- 上線前已經分享過的人（之後刪掉或改成只有自己看的也算），不再通知
insert into private.first_share_notified (user_id)
  select distinct c.user_id from public.cooks c
  where c.user_id is not null and c.published_at is not null and c.visibility = 'friends';

create function private.notify_first_share()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into private.first_share_notified (user_id) values (new.user_id) on conflict do nothing;
  if not found then
    return null;
  end if;
  -- 「不看他的動態」的好友不通知；關掉這一類、封鎖由 notifications 的觸發器擋
  insert into public.notifications (user_id, type, actor_ids, post_id)
    select f.friend_id, 'first_share', array[new.user_id], new.id
    from (
      select case when x.user_low_id = new.user_id then x.user_high_id else x.user_low_id end as friend_id
      from public.friendships x
      where x.status = 'accepted' and new.user_id in (x.user_low_id, x.user_high_id)
    ) f
    where private.can_view_cook(f.friend_id, new.id)
      and not exists (
        select 1 from public.friend_preferences fp
        where fp.user_id = f.friend_id and fp.friend_id = new.user_id and fp.mute_feed
      );
  return null;
end;
$$;
revoke execute on function private.notify_first_share() from public, anon, authenticated, service_role;

-- 發佈、或發佈後從「只有自己」改成好友看得到。名稱要排在 sync_cook_post 後面（通知指到的 posts 要先建好）
create trigger sync_first_share after update of status, visibility on public.cooks
  for each row when (
    new.status = 'published' and new.visibility = 'friends' and new.user_id is not null
    and new.deleted_at is null and new.purged_at is null
    and (old.status is distinct from new.status or old.visibility is distinct from new.visibility))
  execute function private.notify_first_share();

-- 「請你來看」比較具體：被請的人只收那一則。第一次分享的通知先建了，這裡拿掉（推播送出前會重讀通知，讀不到就不送）
create or replace function private.send_look_invites(p_cook_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  v_id uuid;
begin
  for r in
    select i.invitee_id, c.user_id as author_id
    from public.cook_look_invites i
    join public.cooks c on c.id = i.cook_id
    where i.cook_id = p_cook_id and c.visibility = 'friends'
      and private.is_friend(c.user_id, i.invitee_id)
      and not private.is_blocked(c.user_id, i.invitee_id)
      and private.can_view_cook(i.invitee_id, c.id)
      and not exists (
        select 1 from public.friend_preferences fp
        where fp.user_id = i.invitee_id and fp.friend_id = c.user_id and fp.mute_look_invites
      )
  loop
    insert into public.notifications (user_id, type, actor_ids, post_id)
      values (r.invitee_id, 'look_invite', array[r.author_id], p_cook_id)
      returning id into v_id;
    if v_id is not null then
      update public.cook_look_invites i set notified_at = now()
        where i.cook_id = p_cook_id and i.invitee_id = r.invitee_id;
      delete from public.notifications n
        where n.user_id = r.invitee_id and n.type = 'first_share' and n.post_id = p_cook_id;
    end if;
  end loop;
end;
$$;

-- 安裝與通知的提醒只在朋友「回應你」時提（02），第一次分享不算
create or replace function private.last_friend_activity(p_user uuid)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select max(n.updated_at) from public.notifications n
  where n.user_id = p_user and n.type not in ('feedback_reply', 'system_alert', 'seasonal_draft', 'join_request', 'first_share');
$$;
