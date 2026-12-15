-- 2-74 大頭貼跟著資料帶：
-- 1. avatar_paths：一次讀好幾個人的大頭貼路徑（SECURITY INVOKER，看得到誰照 photos 的 RLS，和逐一讀一樣）
-- 2. private.avatar_map：給 SECURITY DEFINER 的列表函式用，明確套用同一條規則（看得到身分的人、我邀請的人、本人）
-- 3. feed_page 多回 avatars（這一頁每張卡片上的人 → 大頭貼路徑）、my_friends 多回 avatar_path
-- 舊版 App 照欄位名稱讀，多的欄位不影響，原本的欄位與函式簽名都不變。

---------------------------------------------------------------------------
-- 1. avatar_paths
---------------------------------------------------------------------------
create function public.avatar_paths(p_user_ids uuid[])
returns table (user_id uuid, thumb_path text)
language sql
stable
security invoker
set search_path = ''
as $$
  select p.user_id, p.thumb_path
  from public.photos p
  where p.owner_type = 'avatar'
    and p.user_id = any ((coalesce(p_user_ids, '{}'))[1:100]);
$$;
revoke execute on function public.avatar_paths(uuid[]) from public, anon, service_role;
grant execute on function public.avatar_paths(uuid[]) to authenticated;

---------------------------------------------------------------------------
-- 2. private.avatar_map：user_id（文字）→ 路徑；沒有大頭貼或看不到的人是 null
---------------------------------------------------------------------------
create function private.avatar_map(p_user_ids uuid[])
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_object_agg(u.id::text, (
    select p.thumb_path
    from public.photos p
    where p.owner_type = 'avatar' and p.user_id = u.id
      and (private.can_see_identity(u.id) or private.is_my_invitee(u.id))
  )), '{}'::jsonb)
  from (select distinct x as id from unnest((coalesce(p_user_ids, '{}'))[1:300]) x where x is not null) u;
$$;
revoke execute on function private.avatar_map(uuid[]) from public, anon, authenticated, service_role;

---------------------------------------------------------------------------
-- 3. feed_page（多回 avatars）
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
          -- 歡迎卡片：按過「不認識」的人，他的歡迎卡片不出現在我的動態
          and not (p.kind = 'member_joined' and exists (
            select 1 from public.friend_suggestion_dismissals d
            where d.user_id = v_user and d.dismissed_user_id = p.author_id
          ))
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
-- 4. my_friends（多回 avatar_path）
---------------------------------------------------------------------------
drop function public.my_friends();
create function public.my_friends()
returns table (friend_id uuid, display_name text, muted boolean, latest_cook_title text, look_muted boolean, avatar_path text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
begin
  return query
  with fr as (
    select case when f.user_low_id = v_user then f.user_high_id else f.user_low_id end as friend_id,
           f.accepted_at
    from public.friendships f
    where f.status = 'accepted' and v_user in (f.user_low_id, f.user_high_id)
  ),
  pm as materialized (
    select private.avatar_map(coalesce((select array_agg(fr.friend_id) from fr), '{}')) as m
  )
  select
    fr.friend_id,
    i.display_name,
    coalesce(p.mute_feed, false),
    lc.title,
    coalesce(p.mute_look_invites, false),
    pm.m ->> fr.friend_id::text
  from fr
  cross join pm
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
revoke execute on function public.my_friends() from public, anon, service_role;
grant execute on function public.my_friends() to authenticated;
