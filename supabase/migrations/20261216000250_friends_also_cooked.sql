-- 2-64 朋友也做過、也想做（02 C〈紀錄上的「你也做過這道」〉〈誰也想做、誰做過〉、G；16）
-- 紀錄卡：
--   private.cook_friend_entries：一批卡片，看的人的直接好友各自對得到的已發佈紀錄（同一道菜或同一個網址，
--     用 can_view_cook 判斷看不看得到；不含卡片作者、這張卡接著做的來源作者）。
--   private.cook_friend_cooked：每張卡的人數、最近兩位的名字、最多三位的 user_id（頭像用）。
--   feed_page 的紀錄多回 friends_cooked（只多一個鍵，其他和前一版相同；舊版 App 不讀這個鍵，相容）。
--   public.cook_also_cooked_list：點開「也做過這道」的名單（好友的每一筆加上我自己的，新的在前，分頁）。
-- 想做卡：
--   private.wish_group_pairs_dish：同一則（wish_group_pairs）再加上同一道菜（dish_id）。
--   private.wish_companion_rows：也想做、做過改用上面的配對；做過的紀錄也認同一道菜。別人的想做仍只算已分享的。
--   private.wish_social 多回 also_names、cooked_names（最多兩個名字）、you_also、you_cooked（看的人自己；作者本人看不到「你」）。
--   「我也想做」「已在想做」的 already_mine 仍用 wish_group_pairs（同一道菜網址不同時仍可收）。
--   wish_list_social 多回同樣的欄位（想做頁的清單和動態用同一個名單）。post_card 沿用 wish_social 的欄位。
-- 不動資料表。

---------------------------------------------------------------------------
-- 1. 紀錄卡
---------------------------------------------------------------------------

create function private.cook_friend_entries(p_viewer uuid, p_cook_ids uuid[])
returns table (
  cook_id uuid,
  friend_id uuid,
  entry_id uuid,
  on_date date
)
language sql
stable
security definer
set search_path = ''
as $$
  -- 直接好友（不含封鎖）。好友的紀錄看不看得到 = 已發佈、可見範圍是好友、沒刪除，和 can_view_cook 對好友的判斷相同；
  -- 這裡直接寫條件，不對每一筆呼叫函式（一頁 20 張卡 × 50 位好友時，逐筆呼叫是主要的時間）
  with fr as materialized (
    select f.id from private.friend_ids(p_viewer) f(id) where not private.is_blocked(p_viewer, f.id)
  ),
  fc as (
    select c.id, c.user_id, v.dish_id
    from public.cooks c
    left join public.versions v on v.id = c.version_id
    where c.id = any(p_cook_ids) and c.user_id is distinct from p_viewer
  ),
  -- 這張卡接著做的來源：那位作者已經寫在頭像列，不再列
  src as (
    select s.cook_id, sc.user_id
    from public.cook_sources s
    join public.cooks sc on sc.id = s.source_cook_id
    where s.cook_id = any(p_cook_ids) and s.kind = 'continue'
  ),
  cand as (
    -- 同一道菜
    select fc.id as card_id, c.id as entry_id, c.user_id as friend_id, c.cooked_on
    from fc
    join public.versions v on v.dish_id = fc.dish_id
    join public.cooks c on c.version_id = v.id
    where fc.dish_id is not null and v.user_id in (select fr.id from fr)
    union
    -- 同一個網址（祖先）
    select fc.id, c.id, c.user_id, c.cooked_on
    from fc
    join public.cook_sources sc on sc.cook_id = fc.id and sc.ancestor_id is not null
    join public.cook_sources sf on sf.ancestor_id = sc.ancestor_id
    join public.cooks c on c.id = sf.cook_id
    where c.user_id in (select fr.id from fr)
  )
  select cand.card_id, cand.friend_id, cand.entry_id, cand.cooked_on
  from cand
  join public.cooks c on c.id = cand.entry_id
  join fc on fc.id = cand.card_id
  where c.status = 'published' and c.deleted_at is null and c.purged_at is null
    and cand.friend_id <> fc.user_id
    and c.visibility = 'friends'
    and not exists (select 1 from src where src.cook_id = cand.card_id and src.user_id = cand.friend_id);
$$;
revoke execute on function private.cook_friend_entries(uuid, uuid[]) from public, anon, authenticated, service_role;

create function private.cook_friend_cooked(p_viewer uuid, p_cook_ids uuid[])
returns table (
  cook_id uuid,
  friend_count integer,
  names text[],
  user_ids uuid[]
)
language sql
stable
security definer
set search_path = ''
as $$
  with per as (
    select e.cook_id, e.friend_id, max(e.on_date) as last_on
    from private.cook_friend_entries(p_viewer, p_cook_ids) e
    group by e.cook_id, e.friend_id
  )
  select p.cook_id,
    count(*)::integer,
    (array_agg(i.display_name order by p.last_on desc, p.friend_id) filter (where i.display_name is not null))[1:2],
    (array_agg(p.friend_id order by p.last_on desc, p.friend_id) filter (where i.display_name is not null))[1:3]
  from per p
  left join public.user_identities i on i.user_id = p.friend_id
  group by p.cook_id;
$$;
revoke execute on function private.cook_friend_cooked(uuid, uuid[]) from public, anon, authenticated, service_role;

-- 名單：好友的每一筆，加上我自己做過的每一筆，新的在前。呼叫者要看得到那張卡
create function public.cook_also_cooked_list(
  p_cook_id uuid,
  p_before_on date default null,
  p_before_id uuid default null,
  p_limit integer default 20
)
returns table (
  who text,
  user_id uuid,
  display_name text,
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
    select 'friend'::text as who, e.friend_id as uid, 'cook'::text as kind, e.entry_id as eid, e.on_date as d
    from private.cook_friend_entries(v_user, array[p_cook_id]) e
    union
    select 'you', null::uuid, m.entry_kind, m.entry_id, m.on_date
    from private.cook_my_entries(v_user, array[p_cook_id]) m
  ),
  page as (
    select u.*, (row_number() over (order by u.d desc, u.eid desc)) > v_limit as is_extra
    from u
    where p_before_on is null or (u.d, u.eid) < (p_before_on, p_before_id)
    order by u.d desc, u.eid desc
    limit v_limit + 1
  )
  select
    p.who,
    p.uid,
    (select i.display_name from public.user_identities i where i.user_id = p.uid),
    p.kind,
    p.eid,
    case when p.kind = 'cook'
      then (select c.title from public.cooks c where c.id = p.eid)
      else (select w.title from public.wishes w where w.id = p.eid)
    end,
    p.d,
    case when p.kind = 'cook' then (
      select ph.thumb_path from public.photos ph
      where ph.owner_type = 'cook' and ph.owner_id = p.eid
      order by ph.sort_order limit 1
    ) end,
    exists (select 1 from page x where x.is_extra)
  from page p
  where not p.is_extra
  order by p.d desc, p.eid desc;
end;
$$;
revoke execute on function public.cook_also_cooked_list(uuid, date, uuid, integer) from public, anon, service_role;
grant execute on function public.cook_also_cooked_list(uuid, date, uuid, integer) to authenticated;

---------------------------------------------------------------------------
-- 2. 想做卡
---------------------------------------------------------------------------

-- 同一則（wish_group_pairs）再加上同一道菜。只給名單用；「我也想做」的 already_mine 仍用 wish_group_pairs
create function private.wish_group_pairs_dish(p_ids uuid[])
returns table (wish_id uuid, member_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select g.wish_id, g.member_id from private.wish_group_pairs(p_ids) g
  union
  select x.id, m.id from public.wishes x
    join public.wishes m on m.dish_id = x.dish_id and m.id <> x.id and m.deleted_at is null
    where x.id = any (p_ids) and x.dish_id is not null;
$$;
revoke execute on function private.wish_group_pairs_dish(uuid[]) from public, anon, authenticated, service_role;

create or replace function private.wish_companion_rows(p_viewer uuid, p_ids uuid[])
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
    select w.id, w.user_id, w.ancestor_id, w.dish_id from public.wishes w where w.id = any (p_ids) and w.deleted_at is null
  ),
  -- 看得到的也想做：已分享、沒刪除，作者是直接好友（不含封鎖）；和 can_view_post 對想做的判斷相同，直接寫條件省掉逐筆呼叫
  fr as materialized (
    select f.id from private.friend_ids(p_viewer) f(id) where not private.is_blocked(p_viewer, f.id)
  ),
  wishers as (
    select g.wish_id, m.user_id, m.created_at as at,
      (m.cooked_cook_id is not null or m.done_at is not null) as done,
      case when m.cooked_cook_id is not null and private.can_view_cook(p_viewer, m.cooked_cook_id) then m.cooked_cook_id end as cook_id
    from private.wish_group_pairs_dish(p_ids) g
    join x on x.id = g.wish_id
    join public.wishes m on m.id = g.member_id
    where m.shared_to_feed and m.user_id <> p_viewer and m.user_id <> x.user_id
      and m.user_id in (select fr.id from fr)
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
    union all
    -- 同一道菜：每個人留最近一筆看得到的。好友直接比可見範圍；其他人要場地是我或我的好友，再交給 can_view_cook
    (
      select distinct on (x.id, c.user_id) x.id, c.user_id, c.id, coalesce(c.published_at, c.created_at)
      from x
      join public.versions v on v.dish_id = x.dish_id and v.user_id <> p_viewer and v.user_id <> x.user_id
      join public.cooks c on c.version_id = v.id
      where x.dish_id is not null
        and c.status = 'published' and c.deleted_at is null and c.purged_at is null and c.user_id is not null
        and case
          when v.user_id in (select fr.id from fr) then c.visibility = 'friends'
          else (v.venue_user_id = p_viewer or v.venue_user_id in (select fr.id from fr)) and private.can_view_cook(p_viewer, c.id)
        end
      order by x.id, c.user_id, coalesce(c.published_at, c.created_at) desc
    )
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
  -- 身分等級每個人只算一次（一頁的名單裡同一位朋友會在很多則想做出現）
  lvl as materialized (
    select u.user_id, private.identity_level(p_viewer, u.user_id) as level
    from (select distinct a.user_id from allp a) u
  ),
  lv as (
    select p.*, l.level from allp p join lvl l on l.user_id = p.user_id
  )
  select lv.wish_id, lv.kind, lv.level,
    case when lv.level <> 'anonymous' then lv.user_id end,
    case when lv.level <> 'anonymous' then i.display_name end,
    lv.cook_id, lv.at
  from lv
  left join public.user_identities i on i.user_id = lv.user_id and lv.level <> 'anonymous';
$$;

-- 回傳的欄位變了：先拿掉舊的（只有資料庫函式在用）
drop function private.wish_social(uuid, uuid[]);
create function private.wish_social(p_viewer uuid, p_ids uuid[])
returns table (
  wish_id uuid,
  also_count integer,
  also_name text,
  also_user_ids uuid[],
  cooked_count integer,
  cooked_name text,
  cooked_user_ids uuid[],
  already_mine boolean,
  also_names text[],
  cooked_names text[],
  you_also boolean,
  you_cooked boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  with ids as (
    select w.id, w.dish_id, w.ancestor_id
    from public.wishes w
    where w.id = any (p_ids) and w.deleted_at is null and w.user_id <> p_viewer
  ),
  my_w as (
    select g.wish_id, (m.cooked_cook_id is not null or m.done_at is not null) as done
    from private.wish_group_pairs_dish(p_ids) g
    join ids on ids.id = g.wish_id
    join public.wishes m on m.id = g.member_id
    where m.user_id = p_viewer
  ),
  my_c as (
    select ids.id
    from ids
    join public.versions v on v.user_id = p_viewer and v.dish_id = ids.dish_id
    join public.cooks c on c.version_id = v.id
    where ids.dish_id is not null
      and c.user_id = p_viewer and c.status = 'published' and c.deleted_at is null and c.purged_at is null
    union
    select ids.id
    from ids
    join public.cook_sources s on s.ancestor_id = ids.ancestor_id and s.kind = 'ancestor'
    join public.cooks c on c.id = s.cook_id
    where ids.ancestor_id is not null
      and c.user_id = p_viewer and c.status = 'published' and c.deleted_at is null and c.purged_at is null
  ),
  you as (
    select ids.id,
      (exists (select 1 from my_c where my_c.id = ids.id)
        or exists (select 1 from my_w where my_w.wish_id = ids.id and my_w.done)) as cooked,
      exists (select 1 from my_w where my_w.wish_id = ids.id) as any_mine
    from ids
  )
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
    ),
    coalesce(s.also_names, '{}'),
    coalesce(s.cooked_names, '{}'),
    coalesce(y.any_mine and not y.cooked, false),
    coalesce(y.cooked, false)
  from unnest(p_ids) as i(id)
  left join (
    select r.wish_id,
      (count(*) filter (where r.kind = 'also'))::integer as also_count,
      (array_agg(r.display_name order by r.at desc) filter (where r.kind = 'also' and r.display_name is not null))[1] as also_name,
      (array_agg(r.display_name order by r.at desc) filter (where r.kind = 'also' and r.display_name is not null))[1:2] as also_names,
      (array_agg(r.user_id order by r.at desc) filter (where r.kind = 'also' and r.display_name is not null))[1:3] as also_user_ids,
      (count(*) filter (where r.kind = 'cooked'))::integer as cooked_count,
      (array_agg(r.display_name order by r.at desc) filter (where r.kind = 'cooked' and r.display_name is not null))[1] as cooked_name,
      (array_agg(r.display_name order by r.at desc) filter (where r.kind = 'cooked' and r.display_name is not null))[1:2] as cooked_names,
      (array_agg(r.user_id order by r.at desc) filter (where r.kind = 'cooked' and r.display_name is not null))[1:3] as cooked_user_ids
    from private.wish_companion_rows(p_viewer, p_ids) r
    group by r.wish_id
  ) s on s.wish_id = i.id
  left join you y on y.id = i.id;
$$;
revoke execute on function private.wish_social(uuid, uuid[]) from public, anon, authenticated, service_role;

-- 想做頁的清單用：回傳的欄位多了名字與「你」
drop function public.wish_list_social(uuid[]);
create function public.wish_list_social(p_ids uuid[])
returns table (
  wish_id uuid,
  also_count integer,
  also_name text,
  also_user_ids uuid[],
  cooked_count integer,
  cooked_name text,
  cooked_user_ids uuid[],
  also_names text[],
  cooked_names text[],
  you_also boolean,
  you_cooked boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
  v_ids uuid[];
begin
  if cardinality(coalesce(p_ids, '{}')) > 200 then
    raise exception 'invalid_argument: p_ids' using errcode = '22023';
  end if;
  select coalesce(array_agg(w.id), '{}') into v_ids
    from public.wishes w
    where w.id = any (coalesce(p_ids, '{}')) and w.user_id = v_user and w.deleted_at is null;
  if cardinality(v_ids) = 0 then
    return;
  end if;
  return query
  select s.wish_id, s.also_count, s.also_name, s.also_user_ids, s.cooked_count, s.cooked_name, s.cooked_user_ids,
    s.also_names, s.cooked_names, s.you_also, s.you_cooked
  from private.wish_social(v_user, v_ids) s;
end;
$$;
revoke execute on function public.wish_list_social(uuid[]) from public, anon, service_role;
grant execute on function public.wish_list_social(uuid[]) to authenticated;

---------------------------------------------------------------------------
-- 3. feed_page、post_card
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
