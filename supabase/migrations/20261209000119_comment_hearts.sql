-- 2-34 留言的愛心、2-35 卡片上的留言（02 G、J、K；05 CommentReaction；16）
-- 1. comment_reactions（留言的愛心）、comment_reaction_notices（同一個人對同一則留言只通知一次）
-- 2. 通知類型 comment_reaction：和「留言與回覆」同一個開關；不推播
-- 3. toggle_comment_reaction、comment_reactors、comment_hearts
-- 4. post_social 多回傳 preview_comments（latest_comment 保留給舊版 App）
-- 5. 產品事件白名單加上 social.comment_reaction

---------------------------------------------------------------------------
-- 1. 資料表
---------------------------------------------------------------------------

create table public.comment_reactions (
  id uuid primary key default private.uuid_v7() check (private.is_uuid_v7(id)),
  user_id uuid not null references auth.users (id) on delete cascade,
  comment_id uuid not null references public.comments (id) on delete cascade,
  -- 目前只有愛心；之後要加種類只放寬檢查
  kind text not null default 'heart' check (kind in ('heart')),
  created_at timestamptz not null default now(),
  unique (user_id, comment_id, kind)
);

create index comment_reactions_comment on public.comment_reactions (comment_id);

alter table public.comment_reactions enable row level security;
revoke all on public.comment_reactions from anon, authenticated, service_role;
grant select on public.comment_reactions to authenticated;

-- 看得到那則留言（留言的 RLS：看得到動態、沒刪除、沒和留言的人互相封鎖），不含和自己互相封鎖的人按的
create policy "看得到留言的人讀愛心" on public.comment_reactions for select to authenticated
  using (
    not private.is_blocked((select auth.uid()), user_id)
    and exists (select 1 from public.comments c where c.id = comment_id)
  );

-- 誰對哪一則留言通知過愛心：同一個人對同一則只通知一次。App 讀不到，只有函式用
create table public.comment_reaction_notices (
  comment_id uuid not null references public.comments (id) on delete cascade,
  actor_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (comment_id, actor_id)
);
alter table public.comment_reaction_notices enable row level security;
revoke all on public.comment_reaction_notices from anon, authenticated, service_role;

---------------------------------------------------------------------------
-- 2. 通知類型
---------------------------------------------------------------------------

alter table public.notifications drop constraint notifications_type_check;
alter table public.notifications
  add constraint notifications_type_check check (type in (
    'wish_your_cook', 'continued_your_cook', 'comment', 'comment_reply', 'reaction', 'comment_reaction',
    'invitee_joined', 'friend_request', 'try_later_your_cook', 'adopted_your_cook'
  ));

alter table public.user_settings drop constraint user_settings_notify_check;
alter table public.user_settings
  add constraint user_settings_notify_check check (extensions.jsonb_matches_schema(
    '{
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
        "adopted_your_cook": { "type": "boolean" }
      }
    }',
    notify
  ));

-- comment_reaction 和「留言與回覆」同一個開關：新版 App 三個鍵一起存；
-- 舊版 App 只存 comment，所以沒有 comment_reaction 時看 comment
create or replace function private.notify_enabled(p_user uuid, p_type text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select case
      when p_type = 'comment_reaction' then coalesce(s.notify ->> 'comment_reaction', s.notify ->> 'comment')
      else s.notify ->> p_type
    end::boolean
    from public.user_settings s where s.user_id = p_user
  ), true);
$$;

-- 推播：留言的愛心只進通知中心，不推
create or replace function private.dispatch_push()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.type = 'comment_reaction' then
    return null;
  end if;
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

---------------------------------------------------------------------------
-- 3. 函式
---------------------------------------------------------------------------

-- 看得到一則留言：留言還在、看得到那則動態、沒和留言的人互相封鎖（和留言的 RLS 同一套）
create function private.can_view_comment(p_user uuid, p_comment_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.comments c
    join public.posts p on p.id = c.post_id and p.deleted_at is null
    where c.id = p_comment_id
      and c.deleted_at is null
      and private.can_view_post(p_user, c.post_id)
      and not private.is_blocked(p_user, c.user_id)
  );
$$;
revoke execute on function private.can_view_comment(uuid, uuid) from public, anon, authenticated, service_role;

-- 按或取消留言的愛心；回傳按完之後是不是按著。
-- 第一次按（這個人對這則留言從沒通知過）時通知留言的人：不是自己、留言的人看得到那則動態、沒關掉「留言與回覆」。
-- 同一則動態底下的留言愛心，依 notification_merge_minutes 合併進還沒讀的那則（notify_merge）
create function public.toggle_comment_reaction(p_comment_id uuid, p_kind text default 'heart')
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
  v_deleted integer;
  v_owner uuid;
  v_post uuid;
  v_new integer;
begin
  if not private.can_view_comment(v_user, p_comment_id) then
    raise exception 'comment_not_found' using errcode = 'P0002';
  end if;
  delete from public.comment_reactions r where r.user_id = v_user and r.comment_id = p_comment_id and r.kind = p_kind;
  get diagnostics v_deleted = row_count;
  if v_deleted > 0 then
    return false;
  end if;
  -- kind 不是 heart 時由資料表的檢查擋下（23514）
  insert into public.comment_reactions (user_id, comment_id, kind) values (v_user, p_comment_id, p_kind);

  select c.user_id, c.post_id into v_owner, v_post from public.comments c where c.id = p_comment_id;
  if v_owner is not null
     and v_owner <> v_user
     and private.can_view_post(v_owner, v_post)
     and private.notify_enabled(v_owner, 'comment_reaction') then
    insert into public.comment_reaction_notices (comment_id, actor_id) values (p_comment_id, v_user)
      on conflict do nothing;
    get diagnostics v_new = row_count;
    if v_new > 0 then
      perform private.notify_merge(v_owner, 'comment_reaction', v_post, v_user);
    end if;
  end if;
  return true;
end;
$$;

revoke execute on function public.toggle_comment_reaction(uuid, text) from public, anon, service_role;
grant execute on function public.toggle_comment_reaction(uuid, text) to authenticated;

-- 一則留言按愛心的人（和 post_reactors 同一套身分規則）：看不到身分的人不回傳 user_id 與名字；
-- 互相封鎖的人不出現；看不到這則留言就回錯誤
create function public.comment_reactors(p_comment_id uuid)
returns table (
  kind text,
  level text,
  person integer,
  user_id uuid,
  display_name text,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
begin
  if not private.can_view_comment(v_user, p_comment_id) then
    raise exception 'comment_not_found' using errcode = 'P0002';
  end if;

  return query
  select
    x.kind,
    x.level,
    (dense_rank() over (order by x.first_at, x.user_id))::integer,
    case when x.level <> 'anonymous' then x.user_id end,
    case when x.level <> 'anonymous' then i.display_name end,
    x.created_at
  from (
    select r.kind, r.user_id, r.created_at, private.identity_level(v_user, r.user_id) as level,
      min(r.created_at) over (partition by r.user_id) as first_at
    from public.comment_reactions r
    where r.comment_id = p_comment_id
      and not private.is_blocked(v_user, r.user_id)
  ) x
  left join public.user_identities i on i.user_id = x.user_id and x.level <> 'anonymous'
  order by x.created_at, x.kind, x.user_id;
end;
$$;

revoke execute on function public.comment_reactors(uuid) from public, anon, service_role;
grant execute on function public.comment_reactors(uuid) to authenticated;

-- 一則動態底下每則留言的愛心數與自己有沒有按（留言面板用）。
-- 用呼叫者的權限執行：看不到的留言、互相封鎖的人按的都不算
create function public.comment_hearts(p_post_id uuid)
returns table (
  comment_id uuid,
  count integer,
  mine boolean
)
language sql
stable
security invoker
set search_path = ''
as $$
  select r.comment_id, count(*)::int, bool_or(r.user_id = (select auth.uid()))
  from public.comment_reactions r
  join public.comments c on c.id = r.comment_id
  where c.post_id = p_post_id
  group by r.comment_id;
$$;

revoke execute on function public.comment_hearts(uuid) from public, anon, service_role;
grant execute on function public.comment_hearts(uuid) to authenticated;

---------------------------------------------------------------------------
-- 4. post_social：加上 preview_comments
---------------------------------------------------------------------------
-- 卡片上的留言（02 G）：最新一則，加上按愛心最多的一則（至少 2 人、不是最新那則）；沒有就取最新兩則。
-- 依時間舊的在前。每則帶顯示名字：level 是 self、named（看得到身分）、anonymous（看不到身分）、gone（刪除帳號）。
-- 名字照 user_identities 的 RLS（看得到身分的人才讀得到），不靠前端隱藏。

drop function public.post_social(uuid[]);

create function public.post_social(p_post_ids uuid[])
returns table (
  post_id uuid,
  reactions jsonb,
  comment_count integer,
  latest_comment jsonb,
  reactor_count integer,
  preview_comments jsonb
)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    pid,
    coalesce((
      select jsonb_agg(
        jsonb_build_object('kind', x.kind, 'count', x.n, 'mine', x.mine)
        order by x.n desc, x.first_at
      )
      from (
        select r.kind, count(*)::int as n, bool_or(r.user_id = (select auth.uid())) as mine, min(r.created_at) as first_at
        from public.reactions r
        where r.post_id = pid
        group by r.kind
      ) x
    ), '[]'::jsonb),
    (select count(*)::int from public.comments c where c.post_id = pid),
    (
      select jsonb_build_object('id', c.id, 'user_id', c.user_id, 'text', c.text, 'created_at', c.created_at)
      from public.comments c
      where c.post_id = pid
      order by c.created_at desc, c.id desc
      limit 1
    ),
    (select count(distinct r.user_id)::int from public.reactions r where r.post_id = pid),
    coalesce((
      with cs as (
        select c.id, c.user_id, c.text, c.created_at,
          (select count(*)::int from public.comment_reactions cr where cr.comment_id = c.id) as hearts,
          row_number() over (order by c.created_at desc, c.id desc) as recency
        from public.comments c
        where c.post_id = pid
      ),
      top as (
        select cs.id from cs
        where cs.recency > 1 and cs.hearts >= 2
        order by cs.hearts desc, cs.created_at desc, cs.id desc
        limit 1
      ),
      picked as (
        select cs.* from cs
        where cs.recency = 1
          or cs.id = (select top.id from top)
          or (cs.recency = 2 and not exists (select 1 from top))
      )
      select jsonb_agg(
        jsonb_build_object(
          'id', p.id,
          'text', p.text,
          'created_at', p.created_at,
          'hearts', p.hearts,
          'level', case
            when p.user_id is null then 'gone'
            when p.user_id = (select auth.uid()) then 'self'
            when i.display_name is not null then 'named'
            else 'anonymous'
          end,
          'display_name', i.display_name
        )
        order by p.created_at, p.id
      )
      from picked p
      left join public.user_identities i on i.user_id = p.user_id
    ), '[]'::jsonb)
  from unnest(p_post_ids[1:50]) as pid;
$$;

revoke execute on function public.post_social(uuid[]) from public, anon, service_role;
grant execute on function public.post_social(uuid[]) to authenticated;

---------------------------------------------------------------------------
-- 5. 產品事件白名單：加上 social.comment_reaction
---------------------------------------------------------------------------
create or replace function private.product_event_names()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['app.open', 'screen.view', 'cook.start', 'cook.photos_picked', 'cook.publish', 'cook.abandon', 'cook.draft_saved', 'cook.draft_published', 'cook.edited', 'cook.starred', 'cook.deleted', 'cook.restored', 'version.branched', 'link.pasted', 'share_in.received', 'wish.add', 'wish.cooked', 'wish.marked_done', 'wish.deleted', 'friend.added', 'friend.muted', 'friend.removed', 'friend.blocked', 'friend.suggestion_dismissed', 'welcome.hidden', 'invite.created', 'invite.shared', 'social.reaction', 'social.comment', 'social.comment_deleted', 'social.reactors_opened', 'social.comment_reaction', 'notification.opened', 'push.ask', 'push.permission', 'push.toggled', 'feed.end_reached', 'feed.new_loaded', 'onboarding.step', 'settings.changed', 'error']
$$;
