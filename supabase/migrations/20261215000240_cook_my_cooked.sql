-- 2-61 紀錄知道你有沒有做過同一道菜（02 C〈紀錄上的「你也做過這道」〉；16）
-- 1. private.cook_my_entries：一批朋友的紀錄，各自對得到我哪幾筆「做過的事」。
--    做過的事 = 我發佈的紀錄（沒刪除），或做過了的想做（標成做過了，或寫出的紀錄還在；寫出的紀錄在就算那筆紀錄）。
--    對得到：同一道菜（版本的一道菜）、同一個網址（祖先）、我接著這筆做（from_this）、這筆接著我的做（from_mine）。
--    自己的紀錄不算。
-- 2. private.cook_my_cooked：每筆紀錄一列：relation（from_mine 優先，再 from_this，再 same_dish）、
--    最近的一筆（紀錄或只標成做過了的想做）與日期、是不是不只一筆（只回有沒有，不回次數）。
-- 3. public.cook_my_cooked：朋友的一筆紀錄頁用，呼叫者要看得到那筆紀錄。
--    public.cook_my_cooked_list：點開「你也做過這道」的面板，新的在前，分頁。
-- 4. feed_page 的紀錄多回 my_cooked（只多一個鍵，其他和前一版相同；舊版 App 不讀這個鍵，相容）。
-- 不動資料表。

create function private.cook_my_entries(p_viewer uuid, p_cook_ids uuid[])
returns table (
  cook_id uuid,
  relation text,
  entry_kind text,
  entry_id uuid,
  on_date date
)
language sql
stable
security definer
set search_path = ''
as $$
  with fc as (
    select c.id, v.dish_id
    from public.cooks c
    left join public.versions v on v.id = c.version_id
    where c.id = any(p_cook_ids) and c.user_id <> p_viewer
  ),
  my as (
    select m.id, m.cooked_on, vm.dish_id
    from public.cooks m
    left join public.versions vm on vm.id = m.version_id
    where m.user_id = p_viewer and m.status = 'published' and m.deleted_at is null and m.purged_at is null
  )
  -- 同一道菜
  select fc.id, 'same_dish', 'cook', my.id, my.cooked_on
  from fc join my on my.dish_id = fc.dish_id
  where fc.dish_id is not null
  union all
  -- 同一個網址（祖先）
  select fc.id, 'same_dish', 'cook', my.id, my.cooked_on
  from fc
  join public.cook_sources sc on sc.cook_id = fc.id and sc.ancestor_id is not null
  join public.cook_sources sm on sm.ancestor_id = sc.ancestor_id
  join my on my.id = sm.cook_id
  union all
  -- 我接著這筆做
  select fc.id, 'from_this', 'cook', my.id, my.cooked_on
  from fc
  join public.cook_sources s on s.source_cook_id = fc.id and s.kind = 'continue'
  join my on my.id = s.cook_id
  union all
  -- 這筆接著我的做
  select fc.id, 'from_mine', 'cook', my.id, my.cooked_on
  from fc
  join public.cook_sources s on s.cook_id = fc.id and s.kind = 'continue'
  join my on my.id = s.source_cook_id
  union all
  -- 做過了的想做：寫出的紀錄還在就算那筆紀錄，否則是只標成做過了的想做
  select
    fc.id,
    case when w.source_cook_id = fc.id then 'from_this' else 'same_dish' end,
    case when ck.id is not null then 'cook' else 'wish' end,
    coalesce(ck.id, w.id),
    case when ck.id is not null then ck.cooked_on else (w.done_at at time zone 'Asia/Taipei')::date end
  from fc
  join public.wishes w on w.user_id = p_viewer and w.deleted_at is null
  left join public.cooks ck on ck.id = w.cooked_cook_id and ck.user_id = p_viewer
    and ck.status = 'published' and ck.deleted_at is null and ck.purged_at is null
  where (ck.id is not null or w.done_at is not null)
    and (
      w.source_cook_id = fc.id
      or (fc.dish_id is not null and w.dish_id = fc.dish_id)
      or (w.ancestor_id is not null and exists (
        select 1 from public.cook_sources s where s.cook_id = fc.id and s.ancestor_id = w.ancestor_id
      ))
    );
$$;
revoke execute on function private.cook_my_entries(uuid, uuid[]) from public, anon, authenticated, service_role;

create function private.cook_my_cooked(p_viewer uuid, p_cook_ids uuid[])
returns table (
  cook_id uuid,
  relation text,
  last_kind text,
  last_id uuid,
  last_on date,
  multiple boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  with e as materialized (
    select * from private.cook_my_entries(p_viewer, p_cook_ids)
  ),
  rel as (
    select e.cook_id,
      case
        when bool_or(e.relation = 'from_mine') then 'from_mine'
        when bool_or(e.relation = 'from_this') then 'from_this'
        else 'same_dish'
      end as relation
    from e
    group by e.cook_id
  ),
  uniq as (
    select distinct e.cook_id, e.entry_kind, e.entry_id, e.on_date from e
  ),
  latest as (
    select distinct on (u.cook_id) u.cook_id, u.entry_kind, u.entry_id, u.on_date
    from uniq u
    order by u.cook_id, u.on_date desc, u.entry_id desc
  ),
  n as (
    select u.cook_id, count(*) as n from uniq u group by u.cook_id
  )
  select l.cook_id, r.relation, l.entry_kind, l.entry_id, l.on_date, n.n > 1
  from latest l
  join rel r on r.cook_id = l.cook_id
  join n on n.cook_id = l.cook_id;
$$;
revoke execute on function private.cook_my_cooked(uuid, uuid[]) from public, anon, authenticated, service_role;

create function public.cook_my_cooked(p_cook_id uuid)
returns table (
  relation text,
  last_kind text,
  last_id uuid,
  last_on date,
  multiple boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
begin
  if not private.can_view_cook(v_user, p_cook_id) then
    return;
  end if;
  return query
  select m.relation, m.last_kind, m.last_id, m.last_on, m.multiple
  from private.cook_my_cooked(v_user, array[p_cook_id]) m;
end;
$$;
revoke execute on function public.cook_my_cooked(uuid) from public, anon, service_role;
grant execute on function public.cook_my_cooked(uuid) to authenticated;

-- 面板：我做過同一道的每一筆，新的在前（紀錄有代表照的小圖；只標成做過了的想做沒有）
create function public.cook_my_cooked_list(
  p_cook_id uuid,
  p_before_on date default null,
  p_before_id uuid default null,
  p_limit integer default 20
)
returns table (
  entry_kind text,
  entry_id uuid,
  title text,
  on_date date,
  thumb_path text,
  has_more boolean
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
  if (p_before_on is null) <> (p_before_id is null) then
    raise exception 'invalid_cursor' using errcode = '22023';
  end if;
  if not private.can_view_cook(v_user, p_cook_id) then
    return;
  end if;
  return query
  with u as (
    select distinct e.entry_kind, e.entry_id, e.on_date
    from private.cook_my_entries(v_user, array[p_cook_id]) e
    where p_before_on is null or (e.on_date, e.entry_id) < (p_before_on, p_before_id)
  ),
  page as (
    select u.*, (row_number() over (order by u.on_date desc, u.entry_id desc)) > v_limit as is_extra
    from u
    order by u.on_date desc, u.entry_id desc
    limit v_limit + 1
  )
  select
    p.entry_kind,
    p.entry_id,
    case when p.entry_kind = 'cook'
      then (select c.title from public.cooks c where c.id = p.entry_id)
      else (select w.title from public.wishes w where w.id = p.entry_id)
    end,
    p.on_date,
    case when p.entry_kind = 'cook' then (
      select ph.thumb_path from public.photos ph
      where ph.owner_type = 'cook' and ph.owner_id = p.entry_id
      order by ph.sort_order limit 1
    ) end,
    exists (select 1 from page x where x.is_extra)
  from page p
  where not p.is_extra
  order by p.on_date desc, p.entry_id desc;
end;
$$;
revoke execute on function public.cook_my_cooked_list(uuid, date, uuid, integer) from public, anon, service_role;
grant execute on function public.cook_my_cooked_list(uuid, date, uuid, integer) to authenticated;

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
        'relation', private.welcome_relation(v_user, r.author_id)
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
