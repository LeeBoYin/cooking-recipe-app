-- 2-01 社群資料表與可見範圍（02 I 節、04 ADR-16、05〈可見範圍〉、16 第三、四節）
--
-- 1. 好友、不看動態、封鎖
-- 2. 判斷函式：is_friend、is_blocked、is_friend_of_friend、identity_level，
--    以及照場地規則改寫的 can_view_cook、新的 can_view_post
-- 3. 動態（posts）與它的留言、反應、通知
-- 4. 動態跟著紀錄、版本、想做同步（觸發器，和本體同一個交易）
-- 5. 既有資料表的讀取政策改成照可見範圍：版本、想做、祖先、公開身分
--
-- 這一段只建資料表與讀取規則；寫入（加好友、封鎖、留言、反應、通知）都經之後各段的資料庫函式。

---------------------------------------------------------------------------
-- 0. 設定：留言通知的合併時間
---------------------------------------------------------------------------

alter table public.app_config
  add column notification_merge_minutes integer not null default 10
    check (notification_merge_minutes between 1 and 1440);

---------------------------------------------------------------------------
-- 1. 好友、不看動態、封鎖
---------------------------------------------------------------------------

-- 雙向好友，一組只存一筆（兩人 ID 排序後存）
create table public.friendships (
  id uuid primary key default private.uuid_v7() check (private.is_uuid_v7(id)),
  user_low_id uuid not null references auth.users (id) on delete cascade,
  user_high_id uuid not null references auth.users (id) on delete cascade,
  status text not null check (status in ('pending', 'accepted')),
  requested_by uuid not null references auth.users (id) on delete cascade,
  via text not null check (via in ('invite', 'friend_link')),
  created_at timestamptz not null default now(),
  accepted_at timestamptz,
  check (user_low_id < user_high_id),
  check (requested_by in (user_low_id, user_high_id)),
  check ((status = 'accepted') = (accepted_at is not null)),
  unique (user_low_id, user_high_id)
);

create index friendships_high on public.friendships (user_high_id);

-- 單方面的設定，對方看不到
create table public.friend_preferences (
  user_id uuid not null references auth.users (id) on delete cascade,
  friend_id uuid not null references auth.users (id) on delete cascade,
  mute_feed boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, friend_id),
  check (user_id <> friend_id)
);

create trigger set_timestamps before update on public.friend_preferences
  for each row execute function private.set_timestamps();

create table public.blocks (
  user_id uuid not null references auth.users (id) on delete cascade,
  blocked_user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, blocked_user_id),
  check (user_id <> blocked_user_id)
);

create index blocks_blocked on public.blocks (blocked_user_id);

---------------------------------------------------------------------------
-- 2. 關係的判斷函式（SECURITY DEFINER：RLS 每次都要判斷，不能被政策擋住，也避免互相遞迴）
---------------------------------------------------------------------------

-- 一個人已接受的好友
create function private.friend_ids(p_user uuid)
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select f.user_high_id from public.friendships f where f.user_low_id = p_user and f.status = 'accepted'
  union all
  select f.user_low_id from public.friendships f where f.user_high_id = p_user and f.status = 'accepted';
$$;

create function private.is_friend(p_a uuid, p_b uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_a is not null and p_b is not null and p_a <> p_b and exists (
    select 1 from public.friendships f
    where f.user_low_id = least(p_a, p_b) and f.user_high_id = greatest(p_a, p_b) and f.status = 'accepted'
  );
$$;

-- 任一方封鎖了另一方
create function private.is_blocked(p_a uuid, p_b uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_a is not null and p_b is not null and exists (
    select 1 from public.blocks b
    where (b.user_id = p_a and b.blocked_user_id = p_b) or (b.user_id = p_b and b.blocked_user_id = p_a)
  );
$$;

-- 不是好友，但有一位共同的好友；兩人互相封鎖時不算。
-- 共同好友和任一方有封鎖時，那段好友關係在封鎖時已經刪掉，所以不必另外排除。
create function private.is_friend_of_friend(p_a uuid, p_b uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_a is not null and p_b is not null and p_a <> p_b
    and not private.is_friend(p_a, p_b)
    and not private.is_blocked(p_a, p_b)
    and exists (
      select 1 from private.friend_ids(p_a) fa
      where fa in (select private.friend_ids(p_b))
    );
$$;

-- 看的人能知道這個人是誰嗎：self／named（好友、朋友的朋友）／anonymous（更遠、互相封鎖、帳號已刪除）
create function private.identity_level(p_viewer uuid, p_user uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_viewer is null or p_user is null then 'anonymous'
    when p_viewer = p_user then 'self'
    when private.is_blocked(p_viewer, p_user) then 'anonymous'
    when private.is_friend(p_viewer, p_user) or private.is_friend_of_friend(p_viewer, p_user) then 'named'
    else 'anonymous'
  end;
$$;

---------------------------------------------------------------------------
-- 3. 看不看得到一筆紀錄：場地規則
---------------------------------------------------------------------------
-- 作者本人（含草稿、最近刪除、墓碑）；或者：已發佈、friends、沒刪除、沒變墓碑、沒有和作者互相封鎖，
-- 而且看的人是作者的好友、場地主人的好友，或場地主人本人。
-- 紀錄、版本、照片、來源、差異、祖先、動態與 Storage 都經這一個函式。
create or replace function private.can_view_cook(p_viewer uuid, p_cook_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_viewer is not null and exists (
    select 1
    from public.cooks c
    left join public.versions v on v.id = c.version_id
    where c.id = p_cook_id
      and (
        c.user_id = p_viewer
        or (
          c.status = 'published'
          and c.visibility = 'friends'
          and c.deleted_at is null
          and c.purged_at is null
          and c.user_id is not null
          and not private.is_blocked(p_viewer, c.user_id)
          and (
            private.is_friend(p_viewer, c.user_id)
            or v.venue_user_id = p_viewer
            or private.is_friend(p_viewer, v.venue_user_id)
          )
        )
      )
  );
$$;

-- 一個人已發佈的紀錄（自己的照片牆、朋友的一筆紀錄頁往下載入）：可見範圍放寬後，
-- 依作者取的查詢不能再靠 RLS 先把別人的濾掉，要有自己的索引
create index cooks_user_published on public.cooks (user_id, published_at desc, id desc)
  where status = 'published' and deleted_at is null;

-- 版本：本人；或看得到它任何一筆紀錄的人
create function private.can_view_version(p_viewer uuid, p_version_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_viewer is not null and (
    exists (select 1 from public.versions v where v.id = p_version_id and v.user_id = p_viewer)
    or exists (
      select 1 from public.cooks c
      where c.version_id = p_version_id and c.status = 'published'
        and private.can_view_cook(p_viewer, c.id)
    )
  );
$$;

---------------------------------------------------------------------------
-- 4. 動態（posts）：每一筆發佈的紀錄、每一則分享出去的想做各一筆
---------------------------------------------------------------------------
-- 欄位都從本體抄過來（給動態查詢用索引）；看不看得到仍以本體為準（can_view_post 讀紀錄與想做）。
-- id 等於紀錄或想做的 ID，不設外鍵；由下面的觸發器和本體在同一個交易裡建立、更新、刪除。

create table public.posts (
  id uuid primary key check (private.is_uuid_v7(id)),
  kind text not null check (kind in ('cook', 'wish')),
  author_id uuid references auth.users (id) on delete set null,
  venue_user_id uuid references auth.users (id) on delete set null,
  visibility text not null check (visibility in ('friends', 'private')),
  dish_id text references public.dishes (id) on delete set null,
  published_at timestamptz not null,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger set_timestamps before update on public.posts
  for each row execute function private.set_timestamps();

-- 朋友的動態：先取好友清單，再依作者或場地取（05〈索引設計〉）
create index posts_author_feed on public.posts (author_id, published_at desc, id desc)
  where visibility = 'friends' and deleted_at is null;
create index posts_venue_feed on public.posts (venue_user_id, published_at desc, id desc)
  where visibility = 'friends' and deleted_at is null;
create index posts_dish on public.posts (dish_id, published_at desc) where dish_id is not null;

-- 看不看得到一則動態：紀錄照 can_view_cook；想做是作者本人，或作者的好友且分享中、沒刪除、沒互相封鎖
create function private.can_view_post(p_viewer uuid, p_post_id uuid)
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
      )
  );
$$;

---------------------------------------------------------------------------
-- 5. 留言、反應、通知
---------------------------------------------------------------------------

create table public.comments (
  id uuid primary key check (private.is_uuid_v7(id)),
  post_id uuid not null references public.posts (id) on delete cascade,
  -- 刪除帳號後為空，顯示「一位使用者」
  user_id uuid references auth.users (id) on delete set null,
  -- 回覆只有一層；上層被真正刪除時回覆保留
  parent_comment_id uuid references public.comments (id) on delete set null,
  text text not null check (btrim(text) <> ''),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  deleted_by text check (deleted_by in ('commenter', 'post_author', 'admin')),
  check ((deleted_at is null) = (deleted_by is null)),
  check (parent_comment_id is distinct from id)
);

create index comments_post on public.comments (post_id, created_at) where deleted_at is null;
create index comments_user on public.comments (user_id) where user_id is not null;
create index comments_parent on public.comments (parent_comment_id) where parent_comment_id is not null;

-- 長度依 app_config；回覆只有一層、而且在同一則動態
create function private.comments_before_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.assert_text_limit('comment', new.text);
  if new.parent_comment_id is not null
     and (tg_op = 'INSERT' or new.parent_comment_id is distinct from old.parent_comment_id)
     and not exists (
       select 1 from public.comments p
       where p.id = new.parent_comment_id and p.post_id = new.post_id and p.parent_comment_id is null
     ) then
    raise exception 'comment_reply_invalid' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger comments_before_write before insert or update on public.comments
  for each row execute function private.comments_before_write();
create trigger set_timestamps before update on public.comments
  for each row execute function private.set_timestamps();

-- 24 種精選反應（02 J 節）：只加不刪
create table public.reactions (
  id uuid primary key default private.uuid_v7() check (private.is_uuid_v7(id)),
  user_id uuid not null references auth.users (id) on delete cascade,
  post_id uuid not null references public.posts (id) on delete cascade,
  kind text not null check (kind in (
    'yummy', 'want_to_learn', 'amazing', 'fire', 'drooling', 'heart_eyes', 'love', 'warm',
    'chef_kiss', 'perfect_score', 'thumbs_up', 'wow', 'lol', 'pretty', 'cheers', 'goes_with_rice',
    'spicy', 'want_to_eat', 'comfort_food', 'bento', 'hug', 'well_done', 'thanks', 'cool'
  )),
  created_at timestamptz not null default now(),
  unique (user_id, post_id, kind)
);

create index reactions_post on public.reactions (post_id);

create table public.notifications (
  id uuid primary key default private.uuid_v7() check (private.is_uuid_v7(id)),
  user_id uuid not null references auth.users (id) on delete cascade,
  type text not null check (type in (
    'wish_your_cook', 'continued_your_cook', 'comment', 'comment_reply',
    'invitee_joined', 'friend_request', 'try_later_your_cook', 'adopted_your_cook'
  )),
  -- 最近的幾位（最多 3 位），合併時更新；不含任何內容文字
  actor_ids uuid[] not null default '{}' check (cardinality(actor_ids) <= 3),
  actor_count integer not null default 1 check (actor_count >= 0),
  item_count integer not null default 1 check (item_count >= 1),
  post_id uuid references public.posts (id) on delete cascade,
  created_at timestamptz not null default now(),
  -- 合併時由建立通知的函式更新，通知中心依它排列（標成已讀不改它）
  updated_at timestamptz not null default now(),
  read_at timestamptz
);

create index notifications_user on public.notifications (user_id, updated_at desc);
create index notifications_unread on public.notifications (user_id) where read_at is null;
create index notifications_merge on public.notifications (user_id, post_id, type) where read_at is null;
create index notifications_post on public.notifications (post_id) where post_id is not null;

---------------------------------------------------------------------------
-- 6. 動態跟著本體同步（和本體同一個交易）
---------------------------------------------------------------------------

-- 紀錄：發佈後才有動態；墓碑、退回草稿、真正刪除時連同留言、反應、通知一起刪
create function private.sync_cook_post()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    delete from public.posts p where p.id = old.id;
    return old;
  end if;

  if new.status <> 'published' or new.purged_at is not null then
    delete from public.posts p where p.id = new.id;
    return new;
  end if;

  insert into public.posts as p_old (id, kind, author_id, venue_user_id, visibility, dish_id, published_at, deleted_at)
  select new.id, 'cook', new.user_id, v.venue_user_id, new.visibility, v.dish_id, new.published_at, new.deleted_at
  from public.versions v where v.id = new.version_id
  on conflict (id) do update set
    author_id = excluded.author_id,
    venue_user_id = excluded.venue_user_id,
    visibility = excluded.visibility,
    dish_id = excluded.dish_id,
    published_at = excluded.published_at,
    deleted_at = excluded.deleted_at
  where (p_old.author_id, p_old.venue_user_id, p_old.visibility, p_old.dish_id, p_old.published_at, p_old.deleted_at)
    is distinct from
    (excluded.author_id, excluded.venue_user_id, excluded.visibility, excluded.dish_id, excluded.published_at, excluded.deleted_at);
  return new;
end;
$$;

create trigger sync_cook_post
  after insert or update of status, visibility, deleted_at, purged_at, user_id, version_id, published_at
  on public.cooks
  for each row execute function private.sync_cook_post();
create trigger sync_cook_post_delete after delete on public.cooks
  for each row execute function private.sync_cook_post();

-- 版本的場地或一道菜改了：它的紀錄的動態跟著改
create function private.sync_version_posts()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.posts p
  set venue_user_id = new.venue_user_id, dish_id = new.dish_id
  from public.cooks c
  where c.version_id = new.id and p.id = c.id
    and (p.venue_user_id, p.dish_id) is distinct from (new.venue_user_id, new.dish_id);
  return new;
end;
$$;

create trigger sync_version_posts after update of venue_user_id, dish_id on public.versions
  for each row execute function private.sync_version_posts();

-- 想做：第一次分享時建立動態；取消分享改成 private（留言與反應保留，別人看不到）；真正刪除時一起刪
create function private.sync_wish_post()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    delete from public.posts p where p.id = old.id;
    return old;
  end if;

  if new.shared_to_feed then
    insert into public.posts (id, kind, author_id, venue_user_id, visibility, dish_id, published_at, deleted_at)
    values (new.id, 'wish', new.user_id, new.user_id, 'friends', new.dish_id, now(), new.deleted_at)
    on conflict (id) do update set
      author_id = excluded.author_id,
      venue_user_id = excluded.venue_user_id,
      visibility = 'friends',
      dish_id = excluded.dish_id,
      deleted_at = excluded.deleted_at;
  else
    update public.posts p
    set visibility = 'private', dish_id = new.dish_id, deleted_at = new.deleted_at
    where p.id = new.id;
  end if;
  return new;
end;
$$;

create trigger sync_wish_post after insert or update of shared_to_feed, deleted_at, dish_id, user_id on public.wishes
  for each row execute function private.sync_wish_post();
create trigger sync_wish_post_delete after delete on public.wishes
  for each row execute function private.sync_wish_post();

revoke execute on function
  private.comments_before_write(),
  private.sync_cook_post(),
  private.sync_version_posts(),
  private.sync_wish_post()
  from public, anon, authenticated, service_role;

-- 已經有的資料補上動態
insert into public.posts (id, kind, author_id, venue_user_id, visibility, dish_id, published_at, deleted_at)
select c.id, 'cook', c.user_id, v.venue_user_id, c.visibility, v.dish_id, c.published_at, c.deleted_at
from public.cooks c join public.versions v on v.id = c.version_id
where c.status = 'published' and c.purged_at is null
on conflict (id) do nothing;

insert into public.posts (id, kind, author_id, venue_user_id, visibility, dish_id, published_at, deleted_at)
select w.id, 'wish', w.user_id, w.user_id, 'friends', w.dish_id, w.created_at, w.deleted_at
from public.wishes w
where w.shared_to_feed
on conflict (id) do nothing;

---------------------------------------------------------------------------
-- 7. 公開身分與祖先：照可見範圍
---------------------------------------------------------------------------

-- 暱稱、頭像、自我介紹：identity_level 不是 anonymous 的人；
-- 或在看的人看得到的動態底下留言的人（朋友的朋友在同一個場地裡留言時，名字要顯示得出來）。互相封鎖一律看不到。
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
      and exists (
        select 1 from public.comments cm
        where cm.user_id = p_user_id and cm.deleted_at is null
          and private.can_view_post((select auth.uid()), cm.post_id)
      )
    );
$$;

-- 祖先：自己的紀錄或想做用到的；看得到的紀錄或想做用到的
create or replace function private.can_view_ancestor(p_ancestor_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.cook_sources s
    where s.ancestor_id = p_ancestor_id and private.can_view_cook((select auth.uid()), s.cook_id)
  ) or exists (
    select 1 from public.wishes w
    where w.ancestor_id = p_ancestor_id
      and (w.user_id = (select auth.uid()) or private.can_view_post((select auth.uid()), w.id))
  );
$$;

---------------------------------------------------------------------------
-- 8. 權限（RLS）：App 只能讀；寫入都經資料庫函式（通知的已讀與刪除例外）
---------------------------------------------------------------------------

revoke execute on function
  private.friend_ids(uuid),
  private.is_friend(uuid, uuid),
  private.is_blocked(uuid, uuid),
  private.is_friend_of_friend(uuid, uuid),
  private.identity_level(uuid, uuid),
  private.can_view_version(uuid, uuid),
  private.can_view_post(uuid, uuid)
  from public, anon;
grant execute on function
  private.friend_ids(uuid),
  private.is_friend(uuid, uuid),
  private.is_blocked(uuid, uuid),
  private.is_friend_of_friend(uuid, uuid),
  private.identity_level(uuid, uuid),
  private.can_view_version(uuid, uuid),
  private.can_view_post(uuid, uuid)
  to authenticated;

alter table public.friendships enable row level security;
alter table public.friend_preferences enable row level security;
alter table public.blocks enable row level security;
alter table public.posts enable row level security;
alter table public.comments enable row level security;
alter table public.reactions enable row level security;
alter table public.notifications enable row level security;

-- 雲端的 service_role 對資料表沒有預設權限；本機先收回，兩邊一樣
revoke all on public.friendships, public.friend_preferences, public.blocks, public.posts,
  public.comments, public.reactions, public.notifications
  from anon, authenticated, service_role;
grant select on public.friendships, public.friend_preferences, public.blocks, public.posts,
  public.comments, public.reactions, public.notifications
  to authenticated;
grant update (read_at), delete on public.notifications to authenticated;

-- 好友：兩位當事人（含還沒接受的）
create policy "當事人讀好友關係" on public.friendships for select to authenticated
  using ((select auth.uid()) in (user_low_id, user_high_id));

-- 不看動態：只有設定的人
create policy "本人讀自己的好友設定" on public.friend_preferences for select to authenticated
  using (user_id = (select auth.uid()));

-- 封鎖：只有封鎖的人讀得到，被封鎖的人不知道
create policy "封鎖的人讀封鎖清單" on public.blocks for select to authenticated
  using (user_id = (select auth.uid()));

create policy "看得到的人讀動態" on public.posts for select to authenticated
  using (private.can_view_post((select auth.uid()), id));

-- 留言：看得到那則動態、而且沒和留言的人互相封鎖；刪除的留言不給（有回覆時畫面顯示「這則留言已刪除」）
create policy "看得到動態的人讀留言" on public.comments for select to authenticated
  using (
    deleted_at is null
    and private.can_view_post((select auth.uid()), post_id)
    and not private.is_blocked((select auth.uid()), user_id)
  );

-- 反應：看得到那則動態的人，不含和自己互相封鎖的人按的
create policy "看得到動態的人讀反應" on public.reactions for select to authenticated
  using (
    private.can_view_post((select auth.uid()), post_id)
    and not private.is_blocked((select auth.uid()), user_id)
  );

-- 通知：只有本人；只能改已讀、可以刪
create policy "本人讀自己的通知" on public.notifications for select to authenticated
  using (user_id = (select auth.uid()));
create policy "本人標成已讀" on public.notifications for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
create policy "本人刪自己的通知" on public.notifications for delete to authenticated
  using (user_id = (select auth.uid()));

-- 版本：本人；看得到它任何一筆紀錄的人
drop policy "本人讀自己的版本" on public.versions;
create policy "看得到的人讀版本" on public.versions for select to authenticated
  using (private.can_view_version((select auth.uid()), id));

-- 想做：本人（含最近刪除）；分享出去的給看得到那則動態的人
create policy "看得到動態的人讀分享的想做" on public.wishes for select to authenticated
  using (shared_to_feed and private.can_view_post((select auth.uid()), id));

---------------------------------------------------------------------------
-- 9. 每日維護：通知超過 90 天刪除
---------------------------------------------------------------------------

create function private.purge_old_notifications()
returns void
language sql
set search_path = ''
as $$
  delete from public.notifications n where n.updated_at < now() - interval '90 days';
$$;

revoke execute on function private.purge_old_notifications() from public, anon, authenticated, service_role;

create or replace function private.run_daily_maintenance()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_step text;
  v_failed boolean := false;
begin
  -- 想做先處理：到期被刪掉之後，它參考的紀錄才可能真正刪除
  foreach v_step in array array[
    'purge_old_error_logs', 'purge_old_ai_usage', 'purge_old_notifications',
    'purge_deleted_wishes', 'purge_deleted_cooks'
  ] loop
    begin
      execute format('select private.%I()', v_step);
    exception when others then
      v_failed := true;
      perform private.log_error('cron', 'daily_maintenance_failed', v_step, 'critical');
    end;
  end loop;

  if not v_failed then
    perform private.log_error('cron', 'daily_maintenance_ok', 'daily_maintenance', 'info');
  end if;
end;
$$;
