-- 底部列 Home 的新動態紅點（2-106；02 G〈新動態紅點〉）。
-- 「看到哪裡」記在 user_settings：看過的最新朋友動態的位置（發佈時間＋貼文 ID，和 feed_page 的游標同順序）。App 不能直接改。
-- 只加欄位與函式；feed_page 的輸入和輸出不變，前一版 App 不受影響。

alter table public.user_settings
  add column feed_seen_at timestamptz,
  add column feed_seen_post_id uuid;

---------------------------------------------------------------------------
-- 1. 動態的候選：feed_page、feed_status、mark_feed_seen 共用同一套條件
---------------------------------------------------------------------------
-- 自己的動態（紀錄含只有自己看的；想做只有分享出去的）、不看動態以外的朋友作為作者或場地的動態。
-- 看不看得到還要呼叫的人再用 private.can_view_post 判斷。沒有排序
create function private.feed_candidates(
  p_user uuid,
  p_before_published_at timestamptz default null,
  p_before_id uuid default null
)
returns table (id uuid, kind text, author_id uuid, published_at timestamptz, dish_id text)
language sql
stable
set search_path = ''
as $$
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
    )
$$;
revoke execute on function private.feed_candidates(uuid, timestamptz, uuid) from public, anon, authenticated, service_role;

---------------------------------------------------------------------------
-- 2. feed_page（候選改呼叫 private.feed_candidates，其餘不變）
---------------------------------------------------------------------------
create or replace function public.feed_page(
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
  member_joined jsonb,
  avatars jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $$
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
    (select coalesce(jsonb_object_agg(u::text, pm.m -> (u::text)), '{}'::jsonb) from unnest(ai.uids) u)
  from ranked r
  cross join pm
  left join ids ai on ai.post_id = r.id
  left join public.user_identities i on i.user_id = r.author_id
  left join wsoc ws on ws.wish_id = r.id
  order by r.day desc, r.demoted, r.related desc, r.published_at desc, r.id desc;
end;
$$;

revoke execute on function public.feed_page(timestamptz, uuid, integer) from public, anon, service_role;
grant execute on function public.feed_page(timestamptz, uuid, integer) to authenticated;

---------------------------------------------------------------------------
-- 3. 有沒有新的
---------------------------------------------------------------------------
-- 回一列：動態最新的一則（含自己的，「有新的分享」用）、有沒有比看到的位置新的朋友動態（紅點）、看到哪裡。
-- 只讀。還沒記過看到哪裡時 has_new 是 false、seen_* 是空的
create function public.feed_status()
returns table (
  latest_post_id uuid,
  latest_published_at timestamptz,
  has_new boolean,
  seen_published_at timestamptz,
  seen_post_id uuid
)
language plpgsql
stable
security definer
set search_path = ''
as $$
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

revoke execute on function public.feed_status() from public, anon, service_role;
grant execute on function public.feed_status() to authenticated;

---------------------------------------------------------------------------
-- 4. 記下看到哪裡
---------------------------------------------------------------------------
-- 第一次呼叫（動態第一次畫出來）只記起點：現在以前的都算看過，之後發佈的才算新的（沒有朋友動態時也一樣）。
-- 之後傳看到的貼文 ID：只收我看得到的朋友動態，只往前、不往回；其他情況什麼都不做。時間由資料庫查
create function public.mark_feed_seen(p_post_id uuid default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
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
    and c.author_id is distinct from v_user
    and (c.published_at, c.id) > (v_at, v_id)
    and private.can_view_post(v_user, c.id);
end;
$$;

revoke execute on function public.mark_feed_seen(uuid) from public, anon, service_role;
grant execute on function public.mark_feed_seen(uuid) to authenticated;
