-- 時節卡：資料與可見範圍（2-118；02 G〈時節卡〉、05 SeasonalCard 與〈可見範圍〉、16 第三～五節）
-- 每個月一張、所有人共用、沒有作者。每個人只看得到自己和好友的留言與反應；回覆跟著它回的那則留言。
-- 這裡只有資料、可見規則與讀取；草稿、發佈與推播在 2-119。

---------------------------------------------------------------------------
-- 1. 時節卡
---------------------------------------------------------------------------
create table public.seasonal_cards (
  id uuid primary key default private.uuid_v7() check (private.is_uuid_v7(id)),
  year smallint not null check (year between 2026 and 2100),   -- 台灣的年月
  month smallint not null check (month between 1 and 12),
  status text not null default 'draft' check (status in ('draft', 'published')),
  source text not null check (source in ('ai', 'template')),   -- AI 寫的，或程式照固定句型排的
  title text not null check (btrim(title) <> '' and char_length(title) <= 20),
  body text not null check (btrim(body) <> '' and char_length(body) <= 150),
  edited_at timestamptz,                                       -- 管理員最後一次改文字
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (year, month),
  check ((status = 'published') = (published_at is not null))
);
create trigger set_timestamps before update on public.seasonal_cards
  for each row execute function private.set_timestamps();
alter table public.seasonal_cards enable row level security;
revoke all on public.seasonal_cards from anon, authenticated;
grant select on public.seasonal_cards to authenticated;
create policy "已登入的人讀已發佈的時節卡" on public.seasonal_cards for select to authenticated
  using (status = 'published');

alter table public.posts drop constraint posts_kind_check;
alter table public.posts add constraint posts_kind_check check (kind in ('cook', 'wish', 'member_joined', 'seasonal'));
-- 時節卡沒有作者與場地
alter table public.posts add constraint posts_seasonal_check
  check (kind <> 'seasonal' or (author_id is null and venue_user_id is null and visibility = 'friends'));

---------------------------------------------------------------------------
-- 2. 可見範圍
---------------------------------------------------------------------------
create function private.is_seasonal_post(p_post_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.posts p where p.id = p_post_id and p.kind = 'seasonal');
$$;
revoke execute on function private.is_seasonal_post(uuid) from public, anon;
grant execute on function private.is_seasonal_post(uuid) to authenticated;

-- 時節卡底下的留言：開這一串的人是我或好友；回覆跟著它回的那則（那則刪掉了也照它的作者算）。
-- 和寫這則留言的人互相封鎖的看不到。只管時節卡的規則，看不看得到動態由呼叫的地方判斷。
create function private.can_view_seasonal_comment(p_viewer uuid, p_comment_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.comments c
    join public.comments top on top.id = coalesce(c.parent_comment_id, c.id)
    where c.id = p_comment_id
      and (top.user_id = p_viewer or private.is_friend(p_viewer, top.user_id))
      and not private.is_blocked(p_viewer, c.user_id)
      and not private.is_blocked(p_viewer, top.user_id)
  );
$$;
revoke execute on function private.can_view_seasonal_comment(uuid, uuid) from public, anon;
grant execute on function private.can_view_seasonal_comment(uuid, uuid) to authenticated;

-- 時節卡：所有啟用中的使用者，包括發佈之後才加入的
create or replace function private.can_view_post(p_viewer uuid, p_post_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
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
        or (
          p.kind = 'seasonal'
          and p.deleted_at is null
          and exists (
            select 1 from public.user_profiles u
            where u.user_id = p_viewer and u.status = 'active'
          )
        )
      )
  );
$$;

create or replace function private.can_view_comment(p_user uuid, p_comment_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select exists (
    select 1 from public.comments c
    join public.posts p on p.id = c.post_id and p.deleted_at is null
    where c.id = p_comment_id
      and c.deleted_at is null
      and private.can_view_post(p_user, c.post_id)
      and not private.is_blocked(p_user, c.user_id)
      and (p.kind <> 'seasonal' or private.can_view_seasonal_comment(p_user, c.id))
  );
$$;

-- 「在我看得到的動態留過言，就看得到他的暱稱與大頭貼」要照留言看不看得到算：
-- 時節卡人人看得到，只看動態的話，陌生人留一次言就等於對所有人公開身分
create or replace function private.can_see_identity(p_user_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select private.identity_level((select auth.uid()), p_user_id) <> 'anonymous'
    or (
      not private.is_blocked((select auth.uid()), p_user_id)
      and (
        exists (
          select 1 from public.comments cm
          where cm.user_id = p_user_id and cm.deleted_at is null
            and private.can_view_comment((select auth.uid()), cm.id)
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

drop policy "看得到動態的人讀留言" on public.comments;
create policy "看得到動態的人讀留言" on public.comments for select to authenticated
  using (
    deleted_at is null
    and private.can_view_post((select auth.uid()), post_id)
    and not private.is_blocked((select auth.uid()), user_id)
    and (not private.is_seasonal_post(post_id) or private.can_view_seasonal_comment((select auth.uid()), id))
  );

drop policy "看得到動態的人讀反應" on public.reactions;
create policy "看得到動態的人讀反應" on public.reactions for select to authenticated
  using (
    private.can_view_post((select auth.uid()), post_id)
    and not private.is_blocked((select auth.uid()), user_id)
    and (
      not private.is_seasonal_post(post_id)
      or user_id = (select auth.uid())
      or private.is_friend((select auth.uid()), user_id)
    )
  );

-- 時節卡底下只能回覆看得到的留言（不知道是誰的、猜 ID 也不行）
create or replace function private.comments_before_write() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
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
  if tg_op = 'INSERT' and new.parent_comment_id is not null
     and private.is_seasonal_post(new.post_id)
     and not private.can_view_seasonal_comment(new.user_id, new.parent_comment_id) then
    raise exception 'comment_reply_invalid' using errcode = '23514';
  end if;
  return new;
end;
$$;

-- 通知：和 2-124 的版本只差迴圈裡時節卡的那個條件
create or replace function public.add_comment(p_id uuid, p_post_id uuid, p_text text, p_parent_id uuid DEFAULT NULL::uuid) RETURNS public.comments
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
  v_row public.comments;
  v_post public.posts;
  v_parent public.comments;
  r record;
begin
  -- 重送：ID 已經是自己的留言就直接回傳
  select * into v_row from public.comments c where c.id = p_id;
  if found then
    if v_row.user_id is distinct from v_user or v_row.post_id <> p_post_id then
      raise exception 'comment_exists' using errcode = '23505';
    end if;
    return v_row;
  end if;

  if not private.can_view_post(v_user, p_post_id) then
    raise exception 'post_not_found' using errcode = 'P0002';
  end if;
  select * into v_post from public.posts p where p.id = p_post_id and p.deleted_at is null;
  if not found then
    raise exception 'post_not_found' using errcode = 'P0002';
  end if;

  if p_parent_id is not null then
    -- 回覆只能一層、在同一則、上層還在（觸發器再檢查一次）
    select * into v_parent from public.comments c
      where c.id = p_parent_id and c.post_id = p_post_id and c.parent_comment_id is null and c.deleted_at is null;
    if not found then
      raise exception 'comment_reply_invalid' using errcode = '23514';
    end if;
  end if;

  insert into public.comments (id, post_id, user_id, parent_comment_id, text)
  values (p_id, p_post_id, v_user, p_parent_id, btrim(p_text))
  returning * into v_row;

  -- 通知：留言通知動態的作者（comment）。回覆通知三種人，每人最多一則，照這個順序取第一個：
  -- 被回覆的人（comment_reply）、回覆過同一串的人（thread_reply；回覆都刪掉的不算）、動態的作者（comment）。
  -- 自己不通知自己、對方看不到這則動態或互相封鎖的不通知；和開這一串的人互相封鎖的，也不通知他「這一串有新回覆」。
  -- 依收件人排序：同時有兩則回覆時，更新通知的順序一樣，不會互相卡住
  for r in
    select distinct on (x.user_id) x.user_id, x.type
    from (
      select v_parent.user_id, 'comment_reply'::text as type, 1 as priority where p_parent_id is not null
      union all
      select c.user_id, 'thread_reply', 2
      from public.comments c
      where p_parent_id is not null and c.parent_comment_id = p_parent_id and c.deleted_at is null
        and (v_parent.user_id is null or not private.is_blocked(c.user_id, v_parent.user_id))
      union all
      select v_post.author_id, 'comment', 3
    ) x
    where x.user_id is not null and x.user_id <> v_user
    order by x.user_id, x.priority
  loop
    if not private.is_blocked(v_user, r.user_id) and private.can_view_post(r.user_id, p_post_id)
       -- 時節卡：看不到這則回覆的人不通知（例如回覆過這一串，後來和開串的人不是好友了）
       and (v_post.kind <> 'seasonal' or private.can_view_seasonal_comment(r.user_id, v_row.id)) then
      perform private.notify_merge(r.user_id, r.type, p_post_id, v_user);
    end if;
  end loop;
  return v_row;
end;
$$;

---------------------------------------------------------------------------
-- 3. 讀留言與反應的函式（SECURITY DEFINER，不經過上面的政策，規則要寫一樣的）
---------------------------------------------------------------------------
create or replace function public.post_reactors(p_post_id uuid) RETURNS TABLE(kind text, level text, person integer, user_id uuid, display_name text, created_at timestamp with time zone)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
  v_seasonal boolean := private.is_seasonal_post(p_post_id);
begin
  if not private.can_view_post(v_user, p_post_id)
     or not exists (select 1 from public.posts p where p.id = p_post_id and p.deleted_at is null) then
    raise exception 'post_not_found' using errcode = 'P0002';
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
    from public.reactions r
    where r.post_id = p_post_id
      and not private.is_blocked(v_user, r.user_id)
      and (not v_seasonal or r.user_id = v_user or private.is_friend(v_user, r.user_id))
  ) x
  left join public.user_identities i on i.user_id = x.user_id and x.level <> 'anonymous'
  order by x.created_at, x.kind, x.user_id;
end;
$$;

-- 時節卡：反應只算自己和好友的；留言照 can_view_seasonal_comment（99_post_social_same_as_rls.sql 會和政策比對）
create or replace function public.post_social(p_post_ids uuid[]) RETURNS TABLE(post_id uuid, reactions jsonb, comment_count integer, latest_comment jsonb, reactor_count integer, preview_comments jsonb)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  with me as (
    select (select auth.uid()) as uid
  ),
  blocked as (
    select b.blocked_user_id as user_id from public.blocks b where b.user_id = (select uid from me)
    union
    select b.user_id from public.blocks b where b.blocked_user_id = (select uid from me)
  ),
  -- 時節卡底下只算自己和好友的
  circle as materialized (
    select (select uid from me) as user_id
    union all
    select f.friend_id from private.friend_ids((select uid from me)) f(friend_id)
  ),
  ids as (
    select t.pid, t.ord, private.can_view_post((select uid from me), t.pid) as visible,
      private.is_seasonal_post(t.pid) as seasonal
    from unnest(p_post_ids[1:50]) with ordinality as t(pid, ord)
  )
  select
    ids.pid,
    coalesce((
      select jsonb_agg(
        jsonb_build_object('kind', x.kind, 'count', x.n, 'mine', x.mine)
        order by x.n desc, x.first_at
      )
      from (
        select r.kind, count(*)::int as n, bool_or(r.user_id = (select uid from me)) as mine, min(r.created_at) as first_at
        from public.reactions r
        where ids.visible
          and r.post_id = ids.pid
          and not exists (select 1 from blocked bl where bl.user_id = r.user_id)
          and (not ids.seasonal or r.user_id in (select ci.user_id from circle ci))
        group by r.kind
      ) x
    ), '[]'::jsonb),
    (
      select count(*)::int
      from public.comments c
      where ids.visible
        and c.post_id = ids.pid
        and c.deleted_at is null
        and not exists (select 1 from blocked bl where bl.user_id = c.user_id)
        and (not ids.seasonal or exists (
          select 1 from public.comments top
          where top.id = coalesce(c.parent_comment_id, c.id)
            and top.user_id in (select ci.user_id from circle ci)
            and not exists (select 1 from blocked bl where bl.user_id = top.user_id)
        ))
    ),
    (
      select jsonb_build_object('id', c.id, 'user_id', c.user_id, 'text', c.text, 'created_at', c.created_at)
      from public.comments c
      where ids.visible
        and c.post_id = ids.pid
        and c.deleted_at is null
        and not exists (select 1 from blocked bl where bl.user_id = c.user_id)
        and (not ids.seasonal or exists (
          select 1 from public.comments top
          where top.id = coalesce(c.parent_comment_id, c.id)
            and top.user_id in (select ci.user_id from circle ci)
            and not exists (select 1 from blocked bl where bl.user_id = top.user_id)
        ))
      order by c.created_at desc, c.id desc
      limit 1
    ),
    (
      select count(distinct r.user_id)::int
      from public.reactions r
      where ids.visible
        and r.post_id = ids.pid
        and not exists (select 1 from blocked bl where bl.user_id = r.user_id)
        and (not ids.seasonal or r.user_id in (select ci.user_id from circle ci))
    ),
    coalesce((
      with cs as (
        select c.id, c.user_id, c.text, c.created_at,
          (
            select count(*)::int
            from public.comment_reactions cr
            where cr.comment_id = c.id
              and not exists (select 1 from blocked bl where bl.user_id = cr.user_id)
          ) as hearts,
          row_number() over (order by c.created_at desc, c.id desc) as recency
        from public.comments c
        where ids.visible
          and c.post_id = ids.pid
          and c.deleted_at is null
          and not exists (select 1 from blocked bl where bl.user_id = c.user_id)
          and (not ids.seasonal or exists (
            select 1 from public.comments top
            where top.id = coalesce(c.parent_comment_id, c.id)
              and top.user_id in (select ci.user_id from circle ci)
              and not exists (select 1 from blocked bl where bl.user_id = top.user_id)
          ))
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
            when p.user_id = (select uid from me) then 'self'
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
  from ids
  order by ids.ord;
$$;

---------------------------------------------------------------------------
-- 4. 動態：照發佈時間排進時節卡；新動態紅點不算它
---------------------------------------------------------------------------
create or replace function private.feed_candidates(p_user uuid, p_before_published_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id uuid DEFAULT NULL::uuid) RETURNS TABLE(id uuid, kind text, author_id uuid, published_at timestamp with time zone, dish_id text)
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  with unmuted as materialized (
    select f.friend_id
    from private.friend_ids(p_user) f(friend_id)
    where not exists (
      select 1 from public.friend_preferences fp
      where fp.user_id = p_user and fp.friend_id = f.friend_id and fp.mute_feed
    )
  ),
  muted as materialized (
    select fp.friend_id from public.friend_preferences fp where fp.user_id = p_user and fp.mute_feed
  )
  select p.id, p.kind, p.author_id, p.published_at, p.dish_id
  from public.posts p
  where p.deleted_at is null
    and (p_before_published_at is null or (p.published_at, p.id) < (p_before_published_at, p_before_id))
    and (
      (p.author_id = p_user and (p.kind = 'cook' or p.visibility = 'friends'))
      or (
        p.visibility = 'friends'
        and p.author_id is distinct from p_user
        and not exists (select 1 from muted m where m.friend_id = p.author_id)
        -- 歡迎卡片：按過「不認識」的人，他的歡迎卡片不出現在我的動態
        and not (p.kind = 'member_joined' and exists (
          select 1 from public.friend_suggestion_dismissals d
          where d.user_id = p_user and d.dismissed_user_id = p.author_id
        ))
        and (
          p.author_id in (select friend_id from unmuted)
          or p.venue_user_id in (select friend_id from unmuted)
          or p.venue_user_id = p_user
        )
      )
      or p.kind = 'seasonal'
    )
$$;

create or replace function public.feed_status() RETURNS TABLE(latest_post_id uuid, latest_published_at timestamp with time zone, has_new boolean, seen_published_at timestamp with time zone, seen_post_id uuid)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
  v_at timestamptz;
  v_id uuid;
begin
  select s.feed_seen_at, s.feed_seen_post_id into v_at, v_id from public.user_settings s where s.user_id = v_user;

  return query
  with cand as materialized (
    select c.id, c.author_id, c.published_at
    from private.feed_candidates(v_user) c
    where c.kind <> 'seasonal'
    order by c.published_at desc, c.id desc
  ),
  latest as (
    select c.id, c.published_at
    from cand c
    where private.can_view_post(v_user, c.id)
    order by c.published_at desc, c.id desc
    limit 1
  )
  select
    l.id,
    l.published_at,
    v_at is not null and exists (
      select 1 from cand c
      where (c.published_at, c.id) > (v_at, v_id)
        and c.author_id is distinct from v_user
        and private.can_view_post(v_user, c.id)
    ),
    v_at,
    v_id
  from (select 1) one
  left join latest l on true;
end;
$$;

create or replace function public.mark_feed_seen(p_post_id uuid DEFAULT NULL::uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
  v_at timestamptz;
  v_id uuid;
begin
  insert into public.user_settings (user_id) values (v_user) on conflict (user_id) do nothing;
  select s.feed_seen_at, s.feed_seen_post_id into v_at, v_id
  from public.user_settings s where s.user_id = v_user for update;

  if v_at is null then
    update public.user_settings s
    set feed_seen_at = now(), feed_seen_post_id = 'ffffffff-ffff-ffff-ffff-ffffffffffff'
    where s.user_id = v_user;
    return;
  end if;

  if p_post_id is null then
    return;
  end if;

  update public.user_settings s
  set feed_seen_at = c.published_at, feed_seen_post_id = c.id
  from private.feed_candidates(v_user) c
  where s.user_id = v_user
    and c.id = p_post_id
    and c.kind <> 'seasonal'
    and c.author_id is distinct from v_user
    and (c.published_at, c.id) > (v_at, v_id)
    and private.can_view_post(v_user, c.id);
end;
$$;

-- 多回傳 seasonal（年、月、標題、短文）；其他欄位不變，舊版 App 略過不認得的種類
drop function public.feed_page(timestamptz, uuid, integer);
create function public.feed_page(p_before_published_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 20) RETURNS TABLE(post_id uuid, kind text, author_id uuid, author_name text, published_at timestamp with time zone, has_more boolean, cook jsonb, wish jsonb, member_joined jsonb, avatars jsonb, seasonal jsonb)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
  v_limit integer := least(greatest(coalesce(p_limit, 20), 1), 50);
  v_order text := coalesce((select s.feed_order from public.user_settings s where s.user_id = v_user), 'time');
begin
  if (p_before_published_at is null) <> (p_before_id is null) then
    raise exception 'invalid_cursor' using errcode = '22023';
  end if;

  return query
  -- 候選條件和紅點（feed_status）共用 private.feed_candidates。排序留在這一層：
  -- 下面的 visible 才知道候選已經排好，湊滿一頁就停
  with cand as materialized (
    select c.id, c.kind, c.author_id, c.published_at, c.dish_id
    from private.feed_candidates(v_user, p_before_published_at, p_before_id) c
    order by c.published_at desc, c.id desc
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
  -- 這一頁的想做：也想做、做過的人數與名字，一次算完
  wsoc as materialized (
    select s.* from private.wish_social(
      v_user,
      (select coalesce(array_agg(pg.id), '{}') from page pg where pg.kind = 'wish' and not pg.is_extra)
    ) s
  ),
  -- 這一頁朋友的紀錄：我有沒有對得到的想做（02 C〈紀錄上的「你也想做」〉）
  mwish as materialized (
    select m.* from private.cook_my_wish(
      v_user,
      (select coalesce(array_agg(pg.id), '{}') from page pg where pg.kind = 'cook' and not pg.is_extra)
    ) m
  ),
  -- 這一頁朋友的紀錄：我有沒有做過同一道菜（02 C〈紀錄上的「你也做過這道」〉）
  mcooked as materialized (
    select m.* from private.cook_my_cooked(
      v_user,
      (select coalesce(array_agg(pg.id), '{}') from page pg where pg.kind = 'cook' and not pg.is_extra)
    ) m
  ),
  -- 這一頁朋友的紀錄：看得到的好友也做過同一道菜（02 C〈紀錄上的「你也做過這道」〉）
  fcooked as materialized (
    select m.* from private.cook_friend_cooked(
      v_user,
      (select coalesce(array_agg(pg.id), '{}') from page pg where pg.kind = 'cook' and not pg.is_extra)
    ) m
  ),
  -- 這一頁每張卡片會出現的人（作者、也做過的朋友、也想做與做過的人）的大頭貼路徑，整頁一次查完
  ids as materialized (
    select pg.id as post_id,
      array_remove(
        array[pg.author_id]
        || coalesce((select f.user_ids from fcooked f where f.cook_id = pg.id), '{}')
        || coalesce((select s.also_user_ids from wsoc s where s.wish_id = pg.id), '{}')
        || coalesce((select s.cooked_user_ids from wsoc s where s.wish_id = pg.id), '{}'),
        null
      ) as uids
    from page pg
    where not pg.is_extra
  ),
  pm as materialized (
    select private.avatar_map(coalesce((select array_agg(distinct u) from ids, unnest(ids.uids) u), '{}')) as m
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
      -- 照時間：下面三個排序鍵都是固定值，只剩 published_at desc, id desc
      case when v_order = 'related' then (pg.published_at at time zone 'Asia/Taipei')::date end as day,
      -- 同一個人同一天連發：第三筆起往下排
      v_order = 'related' and (row_number() over (
        partition by pg.author_id, (pg.published_at at time zone 'Asia/Taipei')::date
        order by pg.published_at, pg.id
      )) > 2 as demoted,
      v_order = 'related' and pg.author_id is distinct from v_user and (
        -- 作者發佈時請我來看的紀錄
        (pg.kind = 'cook' and exists (
          select 1 from public.cook_look_invites li
          where li.cook_id = pg.id and li.invitee_id = v_user and li.notified_at is not null
        ))
        or pg.dish_id in (select md.dish_id from my_dishes md)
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
        -- 只有被請、而且有送出通知的人看得到「請你來看」
        'invited_me', exists (
          select 1 from public.cook_look_invites li
          where li.cook_id = c.id and li.invitee_id = v_user and li.notified_at is not null
        ),
        -- 朋友的第一次分享：他最早一筆朋友看得到、還在的料理紀錄。自己的、不是好友的不標。
        -- 讀取時算（走 posts_author_feed）：第一篇刪掉或改成只有自己看時，標示移到下一篇
        'first_share', c.visibility = 'friends'
          and c.user_id <> v_user
          and private.is_friend(v_user, c.user_id)
          and not exists (
            select 1 from public.posts fp
            where fp.author_id = c.user_id and fp.kind = 'cook' and fp.visibility = 'friends' and fp.deleted_at is null
              and (fp.published_at, fp.id) < (r.published_at, r.id)
          ),
        'from_wish', c.wish_id is not null and (
          c.user_id = v_user
          or exists (
            select 1 from public.posts wp
            where wp.id = c.wish_id and wp.kind = 'wish' and wp.deleted_at is null and private.can_view_post(v_user, wp.id)
          )
        ),
        -- 「小明 做了他想做的 薑母鴨」的菜名：想做那一筆的菜名，條件和 from_wish 相同
        'from_wish_title', case when c.wish_id is not null and (
          c.user_id = v_user
          or exists (
            select 1 from public.posts wp
            where wp.id = c.wish_id and wp.kind = 'wish' and wp.deleted_at is null and private.can_view_post(v_user, wp.id)
          )
        ) then (select fw.title from public.wishes fw where fw.id = c.wish_id) end,
        -- 「小明 接著做了 阿美的紅燒肉」：看得到來源那一筆、而且認得出作者才給
        'continued', (
          select jsonb_build_object('cook_id', sc.id, 'author_id', sc.user_id, 'author_name', si.display_name, 'title', sc.title)
          from public.cook_sources s
          join public.cooks sc on sc.id = s.source_cook_id
          join public.user_identities si on si.user_id = sc.user_id
          where s.cook_id = c.id and s.kind = 'continue' and sc.user_id <> c.user_id
            and private.can_view_cook(v_user, sc.id)
            and private.identity_level(v_user, sc.user_id) <> 'anonymous'
        ),
        -- 我有沒有對得到的想做（自己的紀錄、沒對到都是 null）
        'my_wish', (
          select jsonb_build_object('wish_id', m.wish_id, 'relation', m.relation, 'added_at', m.added_at)
          from mwish m where m.cook_id = c.id
        ),
        -- 我有沒有做過同一道菜（自己的紀錄、沒對到都是 null）
        'my_cooked', (
          select jsonb_build_object(
            'relation', m.relation, 'last_kind', m.last_kind, 'last_id', m.last_id, 'last_on', m.last_on, 'multiple', m.multiple
          )
          from mcooked m where m.cook_id = c.id
        ),
        -- 好友也做過同一道菜：人數、最近兩位的名字、最多三位的 user_id（沒有就是 null）
        'friends_cooked', (
          select jsonb_build_object('count', f.friend_count, 'names', to_jsonb(coalesce(f.names, '{}')), 'user_ids', to_jsonb(coalesce(f.user_ids, '{}')))
          from fcooked f where f.cook_id = c.id
        ),
        'photos', coalesce((
          select jsonb_agg(jsonb_build_object('thumb_path', ph.thumb_path, 'feed_path', ph.feed_path, 'width', ph.width, 'height', ph.height) order by ph.sort_order)
          from public.photos ph where ph.owner_type = 'cook' and ph.owner_id = c.id
        ), '[]'::jsonb)
      )
      from public.cooks c where c.id = r.id
    ) end,
    -- 想做：菜名、動態的話、祖先、做出來的紀錄（看得到才給）。備註不給
    case when r.kind = 'wish' then (
      select jsonb_build_object(
        'title', w.title,
        'share_text', w.share_text,
        'ancestor', case when a.id is null then null else to_jsonb(a) end,
        'cooked_cook_id', case when private.can_view_cook(v_user, w.cooked_cook_id) then w.cooked_cook_id end,
        'cooked_title', case when private.can_view_cook(v_user, w.cooked_cook_id) then ck.title end,
        'source_cook_id', case when private.can_view_cook(v_user, w.source_cook_id) then w.source_cook_id end,
        'also_count', coalesce(ws.also_count, 0),
        'also_name', ws.also_name,
        'also_user_ids', to_jsonb(coalesce(ws.also_user_ids, '{}')),
        'cooked_count', coalesce(ws.cooked_count, 0),
        'cooked_name', ws.cooked_name,
        'cooked_user_ids', to_jsonb(coalesce(ws.cooked_user_ids, '{}')),
        'already_mine', coalesce(ws.already_mine, false),
        'also_names', to_jsonb(coalesce(ws.also_names, '{}')),
        'cooked_names', to_jsonb(coalesce(ws.cooked_names, '{}')),
        'you_also', coalesce(ws.you_also, false),
        'you_cooked', coalesce(ws.you_cooked, false)
      ) || private.wish_origin(v_user, w.id)
      from public.wishes w
      left join public.ancestors a on a.id = w.ancestor_id
      left join public.cooks ck on ck.id = w.cooked_cook_id
      where w.id = r.id
    ) end,
    -- 歡迎卡片：邀請者，以及看的人和新朋友的關係（還不是好友時卡片上多一個「加好友」）
    case when r.kind = 'member_joined' then (
      select jsonb_build_object(
        'inviter_id', mp.venue_user_id,
        'inviter_name', ii.display_name,
        'relation', private.welcome_relation(v_user, r.author_id)
      )
      from public.posts mp
      left join public.user_identities ii on ii.user_id = mp.venue_user_id
      where mp.id = r.id
    ) end,
    -- 這張卡片上的人的大頭貼路徑：user_id → 路徑（沒有大頭貼或看不到是 null）
    (select coalesce(jsonb_object_agg(u::text, pm.m -> (u::text)), '{}'::jsonb) from unnest(ai.uids) u),
    case when r.kind = 'seasonal' then (
      select jsonb_build_object('year', sc.year, 'month', sc.month, 'title', sc.title, 'body', sc.body)
      from public.seasonal_cards sc where sc.id = r.id and sc.status = 'published'
    ) end
  from ranked r
  cross join pm
  left join ids ai on ai.post_id = r.id
  left join public.user_identities i on i.user_id = r.author_id
  left join wsoc ws on ws.wish_id = r.id
  order by r.day desc, r.demoted, r.related desc, r.published_at desc, r.id desc;
end;
$$;
revoke execute on function public.feed_page(timestamptz, uuid, integer) from public, anon;
grant execute on function public.feed_page(timestamptz, uuid, integer) to authenticated;

-- 單一動態：回覆的通知點進來時，知道是哪個月的時節卡
drop function public.post_card(uuid);
create function public.post_card(p_post_id uuid) RETURNS TABLE(post_id uuid, kind text, author_id uuid, author_name text, published_at timestamp with time zone, wish jsonb, member_joined jsonb, seasonal jsonb)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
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
        'cooked_title', case when private.can_view_cook(v_user, w.cooked_cook_id) then ck.title end,
        'source_cook_id', case when private.can_view_cook(v_user, w.source_cook_id) then w.source_cook_id end,
        'also_count', coalesce(ws.also_count, 0),
        'also_name', ws.also_name,
        'also_user_ids', to_jsonb(coalesce(ws.also_user_ids, '{}')),
        'cooked_count', coalesce(ws.cooked_count, 0),
        'cooked_name', ws.cooked_name,
        'cooked_user_ids', to_jsonb(coalesce(ws.cooked_user_ids, '{}')),
        'already_mine', coalesce(ws.already_mine, false),
        'also_names', to_jsonb(coalesce(ws.also_names, '{}')),
        'cooked_names', to_jsonb(coalesce(ws.cooked_names, '{}')),
        'you_also', coalesce(ws.you_also, false),
        'you_cooked', coalesce(ws.you_cooked, false)
      ) || private.wish_origin(v_user, w.id)
      from public.wishes w
      left join public.ancestors a on a.id = w.ancestor_id
      left join public.cooks ck on ck.id = w.cooked_cook_id
      left join private.wish_social(v_user, array[p.id]) ws on ws.wish_id = w.id
      where w.id = p.id
    ) end,
    case when p.kind = 'member_joined' then (
      select jsonb_build_object(
        'inviter_id', p.venue_user_id,
        'inviter_name', ii.display_name,
        'relation', private.welcome_relation(v_user, p.author_id)
      )
      from public.user_identities ii where ii.user_id = p.venue_user_id
    ) end,
    case when p.kind = 'seasonal' then (
      select jsonb_build_object('year', sc.year, 'month', sc.month, 'title', sc.title, 'body', sc.body)
      from public.seasonal_cards sc where sc.id = p.id and sc.status = 'published'
    ) end
  from public.posts p
  left join public.user_identities i on i.user_id = p.author_id
  where p.id = p_post_id
    and p.kind in ('wish', 'member_joined', 'seasonal')
    and p.deleted_at is null
    and private.can_view_post(v_user, p.id);
end;
$$;
revoke execute on function public.post_card(uuid) from public, anon;
grant execute on function public.post_card(uuid) to authenticated;

---------------------------------------------------------------------------
-- 5. 節日落在哪天、連假（內頁與 2-119 的草稿共用）
---------------------------------------------------------------------------
-- 字典只寫規則（05 Holiday），日期照每天的日曆算。閏月不算節日。
create function private.calendar_holidays(p_from date, p_to date)
returns table (holiday_id text, date date, solar_term_at text)
language sql
stable
security definer
set search_path = ''
as $$
  with h as (
    select x ->> 'id' as id, x -> 'date' as rule
    from public.dict_calendar c, jsonb_array_elements(c.data -> 'holidays') x
  ),
  hit as (
    select h.id, d.date, d.solar_term_at
    from h join public.calendar_days d on d.solar_term = h.rule ->> 'term'
    where h.rule ->> 'type' = 'solar_term'
    union all
    -- offsetDays：除夕是正月初一的前一天，可能落在前一個月
    select h.id, d.date + coalesce((h.rule ->> 'offsetDays')::integer, 0), null
    from h join public.calendar_days d
      on d.lunar_month = (h.rule ->> 'month')::integer and d.lunar_day = (h.rule ->> 'day')::integer and not d.lunar_leap
    where h.rule ->> 'type' = 'lunar'
    union all
    select h.id, g.day::date, null
    from h cross join generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') g(day)
    where extract(month from g.day) = (h.rule ->> 'month')::integer
      and (
        (h.rule ->> 'type' = 'fixed' and extract(day from g.day) = (h.rule ->> 'day')::integer)
        or (h.rule ->> 'type' = 'nth_weekday'
          and extract(dow from g.day) = (h.rule ->> 'weekday')::integer
          and ceil(extract(day from g.day) / 7.0) = (h.rule ->> 'n')::integer)
      )
  )
  select hit.id, hit.date, hit.solar_term_at from hit
  where hit.date between p_from and p_to
  order by hit.date, hit.id;
$$;
revoke execute on function private.calendar_holidays(date, date) from public, anon, authenticated, service_role;

-- 連假：連續 3 天以上放假，和這段期間有重疊的都算；頭尾可能在前後的月份
create function private.calendar_long_weekends(p_from date, p_to date)
returns table (start_date date, end_date date, notes text[])
language sql
stable
security definer
set search_path = ''
as $$
  with off as (
    select d.date, d.note, d.date - (row_number() over (order by d.date))::integer as run
    from public.calendar_days d
    where d.day_off and d.date between p_from - 20 and p_to + 20
  )
  select min(o.date), max(o.date), coalesce((
    select array_agg(n.note order by n.first_date)
    from (select o2.note, min(o2.date) as first_date from off o2 where o2.run = o.run and o2.note is not null group by o2.note) n
  ), '{}')
  from off o
  group by o.run
  having count(*) >= 3 and max(o.date) >= p_from and min(o.date) <= p_to
  order by 1;
$$;
revoke execute on function private.calendar_long_weekends(date, date) from public, anon, authenticated, service_role;

---------------------------------------------------------------------------
-- 6. 內頁與所有月份
---------------------------------------------------------------------------
-- 沒發佈的月份回零列。節氣節日的說明、應景菜與當季食材由 App 讀 dict_calendar。
create function public.seasonal_card_page(p_year integer, p_month integer)
returns table (
  post_id uuid, year integer, month integer, title text, body text, published_at timestamptz,
  days jsonb, holidays jsonb, long_weekends jsonb, has_prev boolean, has_next boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_card public.seasonal_cards;
  v_first date;
  v_last date;
begin
  perform private.require_active_user();
  select * into v_card from public.seasonal_cards c
    where c.year = p_year and c.month = p_month and c.status = 'published';
  if not found then
    return;
  end if;
  v_first := make_date(v_card.year, v_card.month, 1);
  v_last := (v_first + interval '1 month')::date - 1;

  return query
  select
    v_card.id, v_card.year::integer, v_card.month::integer, v_card.title, v_card.body, v_card.published_at,
    coalesce((
      select jsonb_agg(jsonb_build_object(
          'date', d.date, 'solar_term', d.solar_term, 'solar_term_at', d.solar_term_at,
          'lunar_month', d.lunar_month, 'lunar_day', d.lunar_day, 'lunar_leap', d.lunar_leap,
          'day_off', d.day_off, 'note', d.note) order by d.date)
      from public.calendar_days d where d.date between v_first and v_last
    ), '[]'::jsonb),
    coalesce((
      select jsonb_agg(jsonb_build_object('id', h.holiday_id, 'date', h.date, 'solar_term_at', h.solar_term_at) order by h.date, h.holiday_id)
      from private.calendar_holidays(v_first, v_last) h
    ), '[]'::jsonb),
    coalesce((
      select jsonb_agg(jsonb_build_object('start', w.start_date, 'end', w.end_date, 'notes', to_jsonb(w.notes)) order by w.start_date)
      from private.calendar_long_weekends(v_first, v_last) w
    ), '[]'::jsonb),
    exists (
      select 1 from public.seasonal_cards c where c.status = 'published'
        and make_date(c.year, c.month, 1) = (v_first - interval '1 month')::date),
    exists (
      select 1 from public.seasonal_cards c where c.status = 'published'
        and make_date(c.year, c.month, 1) = (v_first + interval '1 month')::date);
end;
$$;
revoke execute on function public.seasonal_card_page(integer, integer) from public, anon;
grant execute on function public.seasonal_card_page(integer, integer) to authenticated;

create function public.seasonal_card_months()
returns table (id uuid, year integer, month integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_active_user();
  return query
  select c.id, c.year::integer, c.month::integer from public.seasonal_cards c
  where c.status = 'published'
  order by c.year desc, c.month desc;
end;
$$;
revoke execute on function public.seasonal_card_months() from public, anon;
grant execute on function public.seasonal_card_months() to authenticated;

---------------------------------------------------------------------------
-- 7. 資料一致性：發佈了沒有動態，或動態沒有對到已發佈的時節卡
---------------------------------------------------------------------------
create or replace function private.data_invariants() RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select jsonb_build_object(
    -- 已發佈、沒被清除的紀錄沒有動態
    'cook_without_post', (
      select count(*) from public.cooks c
      where c.status = 'published' and c.purged_at is null
        and not exists (select 1 from public.posts p where p.id = c.id)),
    -- 紀錄的動態和紀錄對不上（作者、場地、可見範圍、菜、發佈時間、刪除時間）
    'cook_post_mismatch', (
      select count(*) from public.posts p
      join public.cooks c on c.id = p.id
      join public.versions v on v.id = c.version_id
      where p.kind = 'cook'
        and (p.author_id, p.venue_user_id, p.visibility, p.dish_id, p.published_at, p.deleted_at)
          is distinct from (c.user_id, v.venue_user_id, c.visibility, v.dish_id, c.published_at, c.deleted_at)),
    -- 動態指向不存在（或已經不該有動態）的紀錄、想做
    'post_without_source', (
      select count(*) from public.posts p
      where (p.kind = 'cook' and not exists (
              select 1 from public.cooks c where c.id = p.id and c.status = 'published' and c.purged_at is null))
         or (p.kind = 'wish' and not exists (select 1 from public.wishes w where w.id = p.id))),
    -- 分享到動態的想做沒有動態，或對不上
    'wish_post_mismatch', (
      select count(*) from public.wishes w
      left join public.posts p on p.id = w.id
      where w.shared_to_feed
        and (p.id is null
          or (p.author_id, p.visibility, p.dish_id, p.deleted_at)
             is distinct from (w.user_id, 'friends', w.dish_id, w.deleted_at))),
    'seasonal_post_mismatch', (
      select count(*) from public.seasonal_cards s
      full join (select p.id, p.published_at from public.posts p where p.kind = 'seasonal') p on p.id = s.id
      where (s.status = 'published' or p.id is not null)
        and (s.id is null or p.id is null or p.published_at is distinct from s.published_at)),
    -- 帳號少了設定或公開身分
    'user_missing_rows', (
      select count(*) from public.user_profiles u
      where not exists (select 1 from public.user_settings s where s.user_id = u.user_id)
         or not exists (select 1 from public.user_identities i where i.user_id = u.user_id)),
    -- 封鎖了還是好友
    'blocked_friends', (
      select count(*) from public.friendships f
      where f.status = 'accepted'
        and exists (select 1 from public.blocks b
                    where (b.user_id = f.user_low_id and b.blocked_user_id = f.user_high_id)
                       or (b.user_id = f.user_high_id and b.blocked_user_id = f.user_low_id)))
  );
$$;
