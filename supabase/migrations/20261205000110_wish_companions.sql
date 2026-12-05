-- 2-32 我也想做與誰也想做、誰做過（02 C、G、K；05 Wish；16）
-- 1. wishes.source_wish_id：從朋友的哪一則想做按「我也想做」收進來（可空；那則真正刪除時設成空）
-- 2. add_wish 多選填的 p_source_wish_id（放在最後面；舊版 App 用舊參數呼叫照常能用）
-- 3. 名單：private.wish_group_pairs（同一則）、private.wish_companion_rows（也想做、做過）、
--    private.wish_social（動態用的人數與名字）、public.wish_companions（名單面板）
-- 4. feed_page、post_card 的想做多 also_count、also_name、cooked_count、cooked_name、already_mine
-- 5. 通知：有 source_wish_id、分享時，通知那則想做的作者（wish_your_cook，post_id 是那則想做）
-- 只加欄位、加函式、放寬參數，不動現有資料。

---------------------------------------------------------------------------
-- 1. 資料表
---------------------------------------------------------------------------

alter table public.wishes
  add column source_wish_id uuid references public.wishes (id) on delete set null,
  add constraint wishes_source_wish_not_self check (source_wish_id is null or source_wish_id <> id);
create index wishes_source_wish on public.wishes (source_wish_id) where source_wish_id is not null;

---------------------------------------------------------------------------
-- 2. add_wish：多 p_source_wish_id
---------------------------------------------------------------------------
-- 簽名多一個參數就是另一個函式：先拿掉舊的，免得兩個版本都帶預設值時呼叫變得模糊。
-- 新的參數放最後面且有預設值，舊版 App 用 8 個具名參數呼叫照樣解析到這一個。
drop function public.add_wish(uuid, text, text, uuid, text, uuid, boolean, text);
create function public.add_wish(
  p_id uuid,
  p_title text,
  p_note text default null,
  p_ancestor_id uuid default null,
  p_dish_id text default null,
  p_source_cook_id uuid default null,
  p_shared boolean default false,
  p_share_text text default null,
  p_source_wish_id uuid default null
)
returns public.wishes
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
  v_wish public.wishes;
  v_title text := btrim(coalesce(p_title, ''));
  v_dish text := p_dish_id;
begin
  select * into v_wish from public.wishes w where w.id = p_id;
  if found then
    if v_wish.user_id <> v_user then
      raise exception 'wish_id_taken' using errcode = '23505';
    end if;
    return v_wish;
  end if;

  if v_title = '' then
    raise exception 'wish_title_required' using errcode = '23514';
  end if;
  if p_ancestor_id is not null and not exists (select 1 from public.ancestors a where a.id = p_ancestor_id) then
    raise exception 'ancestor_not_found' using errcode = 'P0002';
  end if;
  if p_dish_id is not null and not exists (select 1 from public.dishes d where d.id = p_dish_id) then
    raise exception 'dish_not_found' using errcode = 'P0002';
  end if;
  if p_source_cook_id is not null then
    if not private.can_view_cook(v_user, p_source_cook_id) or exists (
      select 1 from public.cooks c where c.id = p_source_cook_id and (c.user_id = v_user or c.status <> 'published')
    ) then
      raise exception 'source_not_available' using errcode = 'P0002';
    end if;
    select coalesce(v_dish, v.dish_id) into v_dish
      from public.cooks c join public.versions v on v.id = c.version_id where c.id = p_source_cook_id;
  end if;
  -- 朋友已分享、看得到、不是自己的、沒刪除的想做
  if p_source_wish_id is not null and not exists (
    select 1 from public.wishes sw
    where sw.id = p_source_wish_id and sw.user_id <> v_user and sw.shared_to_feed and sw.deleted_at is null
      and private.can_view_post(v_user, sw.id)
  ) then
    raise exception 'source_invalid' using errcode = '23514', detail = 'not_found';
  end if;

  insert into public.wishes (id, user_id, title, note, dish_id, source_cook_id, ancestor_id, shared_to_feed, share_text, source_wish_id)
    values (p_id, v_user, v_title, nullif(btrim(p_note), ''), v_dish, p_source_cook_id, p_ancestor_id,
            coalesce(p_shared, false), nullif(btrim(p_share_text), ''), p_source_wish_id)
    returning * into v_wish;
  return v_wish;
end;
$$;

revoke execute on function public.add_wish(uuid, text, text, uuid, text, uuid, boolean, text, uuid) from public, anon, service_role;
grant execute on function public.add_wish(uuid, text, text, uuid, text, uuid, boolean, text, uuid) to authenticated;

---------------------------------------------------------------------------
-- 3. 名單
---------------------------------------------------------------------------

-- 同一則想做：網址（祖先）相同，或其中一則是從另一則按「我也想做」來的（含兩則都是從同一則來的）。
-- 回傳 (想做, 同一則裡的另一則)，沒刪除的；不管可見範圍，由呼叫的人再篩
create function private.wish_group_pairs(p_ids uuid[])
returns table (wish_id uuid, member_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select x.id, m.id from public.wishes x
    join public.wishes m on m.ancestor_id = x.ancestor_id and m.id <> x.id and m.deleted_at is null
    where x.id = any (p_ids) and x.ancestor_id is not null
  union
  select x.id, m.id from public.wishes x
    join public.wishes m on m.source_wish_id = x.id and m.deleted_at is null
    where x.id = any (p_ids)
  union
  select x.id, m.id from public.wishes x
    join public.wishes m on m.id = x.source_wish_id and m.deleted_at is null
    where x.id = any (p_ids)
  union
  select x.id, m.id from public.wishes x
    join public.wishes m on m.source_wish_id = x.source_wish_id and m.id <> x.id and m.deleted_at is null
    where x.id = any (p_ids) and x.source_wish_id is not null;
$$;
revoke execute on function private.wish_group_pairs(uuid[]) from public, anon, authenticated, service_role;

-- 「也想做」與「做過」的人（p_viewer 看得到的）。每個人在每則想做只一列，算在「做過」優先：
--   also：同一則、已分享、看得到、還沒做過的想做
--   cooked：看得到的紀錄參考了同一個祖先；或同一則、已分享、看得到、做過了的想做（含只標成做過了）
-- 不含看的人自己、也不含那則想做的作者。看不到身分的人（level = anonymous）不回 user_id 與名字。
-- cook_id：做過的人，看得到的那筆紀錄（沒有就空，只標成做過了的不能點）。不經過 note
create function private.wish_companion_rows(p_viewer uuid, p_ids uuid[])
returns table (
  wish_id uuid,
  kind text,
  level text,
  user_id uuid,
  display_name text,
  cook_id uuid,
  at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  with x as (
    select w.id, w.user_id, w.ancestor_id from public.wishes w where w.id = any (p_ids) and w.deleted_at is null
  ),
  wishers as (
    select g.wish_id, m.user_id, m.created_at as at,
      (m.cooked_cook_id is not null or m.done_at is not null) as done,
      case when m.cooked_cook_id is not null and private.can_view_cook(p_viewer, m.cooked_cook_id) then m.cooked_cook_id end as cook_id
    from private.wish_group_pairs(p_ids) g
    join x on x.id = g.wish_id
    join public.wishes m on m.id = g.member_id
    where m.shared_to_feed and m.user_id <> p_viewer and m.user_id <> x.user_id
      and private.can_view_post(p_viewer, m.id)
  ),
  cooks as (
    select x.id as wish_id, c.user_id, c.id as cook_id, coalesce(c.published_at, c.created_at) as at
    from x
    join public.cook_sources s on s.ancestor_id = x.ancestor_id and s.kind = 'ancestor'
    join public.cooks c on c.id = s.cook_id
    where x.ancestor_id is not null
      and c.status = 'published' and c.deleted_at is null and c.purged_at is null
      and c.user_id is not null and c.user_id <> p_viewer and c.user_id <> x.user_id
      and private.can_view_cook(p_viewer, c.id)
  ),
  cooked as (
    select distinct on (a.wish_id, a.user_id) a.wish_id, a.user_id, a.cook_id, a.at
    from (
      select cs.wish_id, cs.user_id, cs.cook_id, cs.at from cooks cs
      union all
      select wd.wish_id, wd.user_id, wd.cook_id, wd.at from wishers wd where wd.done
    ) a
    order by a.wish_id, a.user_id, (a.cook_id is null), a.at desc
  ),
  also as (
    select distinct on (wr.wish_id, wr.user_id) wr.wish_id, wr.user_id, null::uuid as cook_id, wr.at
    from wishers wr
    where not exists (select 1 from cooked cd where cd.wish_id = wr.wish_id and cd.user_id = wr.user_id)
    order by wr.wish_id, wr.user_id, wr.at desc
  ),
  allp as (
    select 'also'::text as kind, a.* from also a
    union all
    select 'cooked'::text, c.* from cooked c
  ),
  lv as (
    select p.*, private.identity_level(p_viewer, p.user_id) as level from allp p
  )
  select lv.wish_id, lv.kind, lv.level,
    case when lv.level <> 'anonymous' then lv.user_id end,
    case when lv.level <> 'anonymous' then i.display_name end,
    lv.cook_id, lv.at
  from lv
  left join public.user_identities i on i.user_id = lv.user_id and lv.level <> 'anonymous';
$$;
revoke execute on function private.wish_companion_rows(uuid, uuid[]) from public, anon, authenticated, service_role;

-- 動態與清單用：每則想做的「也想做」「做過」人數、可以顯示的名字（最近的一位）與最多三位的頭像用 user_id、
-- 看的人自己是否已經有同一則（沒刪除的想做，不管分享與否）。一次算完一頁，不對每列各查一次
create function private.wish_social(p_viewer uuid, p_ids uuid[])
returns table (
  wish_id uuid,
  also_count integer,
  also_name text,
  also_user_ids uuid[],
  cooked_count integer,
  cooked_name text,
  cooked_user_ids uuid[],
  already_mine boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    i.id,
    coalesce(s.also_count, 0),
    s.also_name,
    coalesce(s.also_user_ids, '{}'),
    coalesce(s.cooked_count, 0),
    s.cooked_name,
    coalesce(s.cooked_user_ids, '{}'),
    exists (
      select 1 from private.wish_group_pairs(p_ids) g
      join public.wishes m on m.id = g.member_id
      where g.wish_id = i.id and m.user_id = p_viewer
    )
  from unnest(p_ids) as i(id)
  left join (
    select r.wish_id,
      (count(*) filter (where r.kind = 'also'))::integer as also_count,
      (array_agg(r.display_name order by r.at desc) filter (where r.kind = 'also' and r.display_name is not null))[1] as also_name,
      (array_agg(r.user_id order by r.at desc) filter (where r.kind = 'also' and r.display_name is not null))[1:3] as also_user_ids,
      (count(*) filter (where r.kind = 'cooked'))::integer as cooked_count,
      (array_agg(r.display_name order by r.at desc) filter (where r.kind = 'cooked' and r.display_name is not null))[1] as cooked_name,
      (array_agg(r.user_id order by r.at desc) filter (where r.kind = 'cooked' and r.display_name is not null))[1:3] as cooked_user_ids
    from private.wish_companion_rows(p_viewer, p_ids) r
    group by r.wish_id
  ) s on s.wish_id = i.id;
$$;
revoke execute on function private.wish_social(uuid, uuid[]) from public, anon, authenticated, service_role;

-- 名單面板：呼叫者要是作者，或看得到這則分享的想做；否則回零列
create function public.wish_companions(p_wish_id uuid)
returns table (
  kind text,
  level text,
  user_id uuid,
  display_name text,
  cook_id uuid,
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
  if not exists (
    select 1 from public.wishes w
    where w.id = p_wish_id and w.deleted_at is null
      and (w.user_id = v_user or private.can_view_post(v_user, w.id))
  ) then
    return;
  end if;
  return query
  select r.kind, r.level, r.user_id, r.display_name, r.cook_id, r.at
  from private.wish_companion_rows(v_user, array[p_wish_id]) r
  order by r.kind, r.at desc, r.user_id;
end;
$$;
revoke execute on function public.wish_companions(uuid) from public, anon, service_role;
grant execute on function public.wish_companions(uuid) to authenticated;

---------------------------------------------------------------------------
-- 4. 通知
---------------------------------------------------------------------------

-- 想做分享到動態：
--   有 source_cook_id：通知那筆紀錄的作者（同一個人對同一筆只通知一次）
--   有 source_wish_id：通知那則想做的作者，post_id 是那則想做（同一個人對同一則只通知一次）
-- 沒分享的想做不通知；取消分享再分享不會再通知
create or replace function private.notify_wish_shared()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid;
begin
  if not new.shared_to_feed or new.deleted_at is not null then
    return null;
  end if;
  if tg_op = 'UPDATE' and old.shared_to_feed then
    return null;
  end if;

  if new.source_cook_id is not null then
    select c.user_id into v_owner from public.cooks c
      where c.id = new.source_cook_id and c.status = 'published' and c.deleted_at is null and c.purged_at is null;
    if v_owner is not null and v_owner <> new.user_id and private.is_friend(v_owner, new.user_id)
       and not exists (
         select 1 from public.notifications n
         where n.user_id = v_owner and n.type = 'wish_your_cook' and n.post_id = new.source_cook_id and n.actor_ids = array[new.user_id]
       ) then
      insert into public.notifications (user_id, type, actor_ids, post_id)
        values (v_owner, 'wish_your_cook', array[new.user_id], new.source_cook_id);
    end if;
  end if;

  if new.source_wish_id is not null then
    select sw.user_id into v_owner from public.wishes sw
      where sw.id = new.source_wish_id and sw.shared_to_feed and sw.deleted_at is null;
    if v_owner is not null and v_owner <> new.user_id and private.is_friend(v_owner, new.user_id)
       and not exists (
         select 1 from public.notifications n
         where n.user_id = v_owner and n.type = 'wish_your_cook' and n.post_id = new.source_wish_id and n.actor_ids = array[new.user_id]
       ) then
      insert into public.notifications (user_id, type, actor_ids, post_id)
        values (v_owner, 'wish_your_cook', array[new.user_id], new.source_wish_id);
    end if;
  end if;
  return null;
end;
$$;

---------------------------------------------------------------------------
-- 5. feed_page、post_card：想做多人數與名字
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
          select jsonb_agg(jsonb_build_object('thumb_path', ph.thumb_path, 'feed_path', ph.feed_path) order by ph.sort_order)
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
      )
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
      )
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
