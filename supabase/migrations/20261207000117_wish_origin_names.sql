-- 想做的動態標題：「小明 想做 阿美的薑母鴨」「小明 想做 阿美的紅燒肉」（02 G）
-- feed_page 與 post_card 的想做多回傳來源的作者：從哪一則朋友的想做（source_wish_id）、
-- 或從哪一筆朋友的紀錄（source_cook_id）收進來。看的人看得到那則想做、那筆紀錄才給名字，
-- 看不到（不認識那個人、取消分享、刪除）就沒有，畫面照舊顯示「小明 想做 薑母鴨」。
-- 只多加四個鍵，其他和前一版相同；舊版 App 不讀這幾個鍵，相容。

create function private.wish_origin(p_user uuid, p_wish_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'source_wish_author_id', case when sw.id is not null and private.can_view_post(p_user, sw.id) then sw.user_id end,
    'source_wish_author_name', case when sw.id is not null and private.can_view_post(p_user, sw.id) then swi.display_name end,
    'source_cook_author_id', case when private.can_view_cook(p_user, w.source_cook_id) then sc.user_id end,
    'source_cook_author_name', case when private.can_view_cook(p_user, w.source_cook_id) then sci.display_name end
  )
  from public.wishes w
  left join public.wishes sw on sw.id = w.source_wish_id and sw.deleted_at is null and sw.shared_to_feed
  left join public.user_identities swi on swi.user_id = sw.user_id
  left join public.cooks sc on sc.id = w.source_cook_id
  left join public.user_identities sci on sci.user_id = sc.user_id
  where w.id = p_wish_id;
$$;
revoke execute on function private.wish_origin(uuid, uuid) from public, anon, authenticated, service_role;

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
        'from_wish', c.wish_id is not null and (
          c.user_id = v_user
          or exists (
            select 1 from public.posts wp
            where wp.id = c.wish_id and wp.kind = 'wish' and wp.deleted_at is null and private.can_view_post(v_user, wp.id)
          )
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
        'already_mine', coalesce(ws.already_mine, false)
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
        'relation', case
          when r.author_id = v_user then 'self'
          when private.is_friend(v_user, r.author_id) then 'friend'
          else coalesce((
            select case when f.requested_by = v_user then 'pending_sent' else 'pending_received' end
            from public.friendships f
            where f.user_low_id = least(v_user, r.author_id) and f.user_high_id = greatest(v_user, r.author_id)
          ), case
            -- 任一方不想透過「可能認識」加好友：不顯示「你也認識他嗎？／加好友」
            when not coalesce((select s.show_suggestions from public.user_settings s where s.user_id = v_user), true)
              or not coalesce((select s.suggest_me from public.user_settings s where s.user_id = r.author_id), true)
              then 'unavailable'
            else 'none'
          end)
        end
      )
      from public.posts mp
      left join public.user_identities ii on ii.user_id = mp.venue_user_id
      where mp.id = r.id
    ) end
  from ranked r
  left join public.user_identities i on i.user_id = r.author_id
  left join wsoc ws on ws.wish_id = r.id
  order by r.day desc, r.demoted, r.related desc, r.published_at desc, r.id desc;
end;
$$;

grant execute on function public.feed_page(timestamptz, uuid, integer) to authenticated;

create or replace function public.post_card(p_post_id uuid)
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
        'cooked_title', case when private.can_view_cook(v_user, w.cooked_cook_id) then ck.title end,
        'source_cook_id', case when private.can_view_cook(v_user, w.source_cook_id) then w.source_cook_id end,
        'also_count', coalesce(ws.also_count, 0),
        'also_name', ws.also_name,
        'also_user_ids', to_jsonb(coalesce(ws.also_user_ids, '{}')),
        'cooked_count', coalesce(ws.cooked_count, 0),
        'cooked_name', ws.cooked_name,
        'cooked_user_ids', to_jsonb(coalesce(ws.cooked_user_ids, '{}')),
        'already_mine', coalesce(ws.already_mine, false)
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
