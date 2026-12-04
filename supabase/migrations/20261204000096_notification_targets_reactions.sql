-- 2-20 通知點了去對的地方與反應通知（02 G、K；05 Notification；16 第五、七節）
--   1. notifications.target_cook_id：接著做、也做了的通知，點了要去朋友新做的那一筆（post_id 仍是自己被接著做的那一筆）。
--      新欄位可以是空的：舊的通知沒有它，畫面退回用 post_id
--   2. 新類型 reaction：有人對你的紀錄、分享出去的想做、歡迎卡片按了反應
--      同一個人對同一則動態只通知一次（取消再按、按別種都不再通知）；合併沿用 notify_merge；收件人可以關掉
--   3. 通知中心讀取（my_notifications）多給 target_cook_id；目標那一筆看不到時，通知也不列
--   4. 推播要送的內容（push_prepare）多給 target_cook_id
-- 只加欄位、放寬檢查與新增函式，不動現有資料。

---------------------------------------------------------------------------
-- 1. 資料表
---------------------------------------------------------------------------

alter table public.notifications
  add column target_cook_id uuid references public.cooks (id) on delete cascade;

alter table public.notifications drop constraint notifications_type_check;
alter table public.notifications
  add constraint notifications_type_check check (type in (
    'wish_your_cook', 'continued_your_cook', 'comment', 'comment_reply', 'reaction',
    'invitee_joined', 'friend_request', 'try_later_your_cook', 'adopted_your_cook'
  ));

-- 每一類通知的開關：多一個 reaction（沒設定的當作開啟）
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
        "invitee_joined": { "type": "boolean" },
        "friend_request": { "type": "boolean" },
        "try_later_your_cook": { "type": "boolean" },
        "adopted_your_cook": { "type": "boolean" }
      }
    }',
    notify
  ));

-- 誰對哪一則動態通知過反應：同一個人對同一則只通知一次。App 讀不到，只有函式用
create table public.reaction_notices (
  post_id uuid not null references public.posts (id) on delete cascade,
  actor_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, actor_id)
);
alter table public.reaction_notices enable row level security;
revoke all on public.reaction_notices from anon, authenticated, service_role;

---------------------------------------------------------------------------
-- 2. 接著做：通知帶朋友新做的那一筆
---------------------------------------------------------------------------

create or replace function private.notify_cook_published()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
begin
  for r in
    select s.kind, s.source_cook_id, u.user_id as owner_id
    from public.cook_sources s
    join public.cooks u on u.id = s.source_cook_id
    where s.cook_id = new.id and s.kind in ('continue', 'adopt')
      and u.status = 'published' and u.deleted_at is null and u.purged_at is null
      and u.user_id is not null and u.user_id <> new.user_id
  loop
    if private.can_view_cook(r.owner_id, new.id) then
      insert into public.notifications (user_id, type, actor_ids, post_id, target_cook_id)
        values (r.owner_id, case r.kind when 'continue' then 'continued_your_cook' else 'adopted_your_cook' end,
                array[new.user_id], r.source_cook_id, new.id);
    end if;
  end loop;
  return null;
end;
$$;

---------------------------------------------------------------------------
-- 3. 反應通知
---------------------------------------------------------------------------

-- 和 add_comment 的留言通知同一套條件：動態的作者、不是自己、沒有封鎖、作者看得到這則動態。
-- 作者關掉這一類時什麼都不做（也不記下，之後打開才不會漏）
create or replace function public.toggle_reaction(p_post_id uuid, p_kind text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
  v_deleted integer;
  v_author uuid;
  v_new integer;
begin
  if not private.can_view_post(v_user, p_post_id)
     or not exists (select 1 from public.posts p where p.id = p_post_id and p.deleted_at is null) then
    raise exception 'post_not_found' using errcode = 'P0002';
  end if;
  delete from public.reactions r where r.user_id = v_user and r.post_id = p_post_id and r.kind = p_kind;
  get diagnostics v_deleted = row_count;
  if v_deleted > 0 then
    return false;
  end if;
  -- kind 不在 24 種裡面時由資料表的檢查擋下（23514）
  insert into public.reactions (user_id, post_id, kind) values (v_user, p_post_id, p_kind);

  select p.author_id into v_author from public.posts p where p.id = p_post_id;
  if v_author is not null
     and v_author <> v_user
     and not private.is_blocked(v_user, v_author)
     and private.can_view_post(v_author, p_post_id)
     and private.notify_enabled(v_author, 'reaction') then
    insert into public.reaction_notices (post_id, actor_id) values (p_post_id, v_user)
      on conflict do nothing;
    get diagnostics v_new = row_count;
    if v_new > 0 then
      perform private.notify_merge(v_author, 'reaction', p_post_id, v_user);
    end if;
  end if;
  return true;
end;
$$;

---------------------------------------------------------------------------
-- 4. 讀取：看得到的通知、通知中心
---------------------------------------------------------------------------

-- 看得到的通知：關聯的動態、要去的那一筆紀錄還看得到，而且動作的人不全是被封鎖的
create or replace function private.visible_notifications(p_user uuid)
returns setof public.notifications
language sql
stable
security definer
set search_path = ''
as $$
  select n.* from public.notifications n
  where n.user_id = p_user
    and (n.post_id is null or private.can_view_post(p_user, n.post_id))
    and (n.target_cook_id is null or private.can_view_cook(p_user, n.target_cook_id))
    and (
      cardinality(n.actor_ids) = 0
      or exists (select 1 from unnest(n.actor_ids) a where not private.is_blocked(p_user, a))
    );
$$;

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
  updated_at timestamptz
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
    n.read_at, n.updated_at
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
-- 5. 單一動態頁：一則想做的動態、一張歡迎卡片
---------------------------------------------------------------------------

-- 從通知點進來看一則想做或歡迎卡片（紀錄用原本的一筆紀錄頁）。回傳和 feed_page 同一種欄位的一列：
-- 看不到（刪除、不分享了、私人、封鎖）、不存在、是紀錄，都回零列，畫面顯示「這則動態看不到了」
create function public.post_card(p_post_id uuid)
returns table (
  post_id uuid,
  kind text,
  author_id uuid,
  author_name text,
  published_at timestamptz,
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
begin
  return query
  select
    p.id, p.kind, p.author_id, i.display_name, p.published_at,
    case when p.kind = 'wish' then (
      select jsonb_build_object(
        'title', w.title,
        'share_text', w.share_text,
        'ancestor', case when a.id is null then null else to_jsonb(a) end,
        'cooked_cook_id', case when private.can_view_cook(v_user, w.cooked_cook_id) then w.cooked_cook_id end,
        'cooked_title', case when private.can_view_cook(v_user, w.cooked_cook_id) then ck.title end
      )
      from public.wishes w
      left join public.ancestors a on a.id = w.ancestor_id
      left join public.cooks ck on ck.id = w.cooked_cook_id
      where w.id = p.id
    ) end,
    case when p.kind = 'member_joined' then (
      select jsonb_build_object(
        'inviter_id', p.venue_user_id,
        'inviter_name', ii.display_name,
        'relation', case
          when p.author_id = v_user then 'self'
          when private.is_friend(v_user, p.author_id) then 'friend'
          else coalesce((
            select case when f.requested_by = v_user then 'pending_sent' else 'pending_received' end
            from public.friendships f
            where f.user_low_id = least(v_user, p.author_id) and f.user_high_id = greatest(v_user, p.author_id)
          ), 'none')
        end
      )
      from public.user_identities ii where ii.user_id = p.venue_user_id
    ) end
  from public.posts p
  left join public.user_identities i on i.user_id = p.author_id
  where p.id = p_post_id
    and p.kind in ('wish', 'member_joined')
    and p.deleted_at is null
    and private.can_view_post(v_user, p.id);
end;
$$;

revoke execute on function public.post_card(uuid) from public, anon, service_role;
grant execute on function public.post_card(uuid) to authenticated;

---------------------------------------------------------------------------
-- 6. 推播：要送的內容多給 target_cook_id（點了去哪裡的規則和通知中心共用）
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

  return jsonb_build_object(
    'type', n.type,
    'actor_names', to_jsonb(v_names),
    'actor_count', n.actor_count,
    'post_id', n.post_id,
    'post_kind', v_kind,
    'post_title', v_title,
    'target_cook_id', n.target_cook_id,
    'subscriptions', v_subs
  );
end;
$$;
