-- 打開動態與想做更快（16 第十二節）：
-- 1. 個人設定新增一列時檢查時區，不再每次掃過全部的時區名稱
-- 2. 誰也想做、誰做過：先挑出看得到的人，再逐筆判斷，成本不跟著全站的人數長大
-- 3. 通知的紅點只檢查還沒看過的

-- ── 1. 時區 ──
-- pg_timezone_names 每查一次都要讀約 1,200 個時區檔。「insert … on conflict do update」就算最後只是更新，
-- 也會先跑 insert 的觸發器，時區是欄位的預設值；預設值一定有效，不用查
create or replace function private.user_settings_before_write()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.timezone = 'Asia/Taipei' then
    return new;
  end if;
  if not exists (select 1 from pg_catalog.pg_timezone_names where name = new.timezone) then
    raise exception 'invalid_timezone: %', new.timezone using errcode = '22023';
  end if;
  return new;
end;
$$;

-- ── 2. 誰也想做、誰做過 ──
create or replace function private.wish_companion_rows(p_viewer uuid, p_ids uuid[]) RETURNS TABLE(wish_id uuid, kind text, level text, user_id uuid, display_name text, cook_id uuid, at timestamp with time zone)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  with x as (
    select w.id, w.user_id, w.source_cook_id from public.wishes w where w.id = any (p_ids) and w.deleted_at is null
  ),
  -- 同一道菜的想做與紀錄（規則見 match_pairs）
  pair as materialized (
    select p.* from private.match_pairs(array(select m from private.match_items m join x on x.id = m.wish_id)) p
  ),
  -- 從誰的紀錄收進來的：卡片上已經寫了那個人，不再列。看得到來源才算，和 wish_origin（卡片標題）的判斷相同
  src as materialized (
    select x.id as wish_id, sc.user_id
    from x
    join public.cooks sc on sc.id = x.source_cook_id
    where private.can_view_cook(p_viewer, sc.id)
  ),
  -- 看得到的也想做：已分享、沒刪除，作者是直接好友（不含封鎖）；和 can_view_post 對想做的判斷相同，直接寫條件省掉逐筆呼叫
  fr as materialized (
    select f.id from private.friend_ids(p_viewer) f(id) where not private.is_blocked(p_viewer, f.id)
  ),
  wishers as (
    select g.wish_id, m.user_id, m.created_at as at,
      (m.cooked_cook_id is not null or m.done_at is not null) as done,
      case when m.cooked_cook_id is not null and private.can_view_cook(p_viewer, m.cooked_cook_id) then m.cooked_cook_id end as cook_id
    from pair g
    join x on x.id = g.wish_id
    join public.wishes m on m.id = g.other_wish_id
    where m.deleted_at is null and m.shared_to_feed and m.user_id <> p_viewer and m.user_id <> x.user_id
      and m.user_id in (select fr.id from fr)
  ),
  -- 每個人留最近一筆看得到的。同一道菜的紀錄可能來自全站的人，先分成兩種再判斷：
  -- 好友直接比可見範圍；其他人要場地是我或我的好友，再交給 can_view_cook
  cooks as (
    select distinct on (x.id, c.user_id) x.id as wish_id, c.user_id, c.id as cook_id, coalesce(c.published_at, c.created_at) as at
    from (
      select g.wish_id, c0.id as cid from pair g join public.cooks c0 on c0.id = g.other_cook_id
      where c0.user_id in (select fr.id from fr) and c0.visibility = 'friends'
      union all
      select g.wish_id, c0.id from pair g join public.cooks c0 on c0.id = g.other_cook_id
      where c0.user_id not in (select fr.id from fr)
        and c0.version_id in (select v.id from public.versions v where v.venue_user_id = p_viewer or v.venue_user_id in (select fr.id from fr))
        and private.can_view_cook(p_viewer, c0.id)
    ) k
    join x on x.id = k.wish_id
    join public.cooks c on c.id = k.cid
    where c.status = 'published' and c.deleted_at is null and c.purged_at is null
      and c.user_id is not null and c.user_id <> p_viewer and c.user_id <> x.user_id
    order by x.id, c.user_id, coalesce(c.published_at, c.created_at) desc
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
    select u.*
    from (
      select 'also'::text as kind, a.* from also a
      union all
      select 'cooked'::text, c.* from cooked c
    ) u
    where not exists (select 1 from src where src.wish_id = u.wish_id and src.user_id = u.user_id)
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

-- ── 3. 通知的紅點 ──
-- 這一則通知看不看得到（清單與紅點共用）：動態與紀錄看得到、至少有一個人沒封鎖
create function private.can_view_notification(p_user uuid, n public.notifications)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (n.post_id is null or private.can_view_post(p_user, n.post_id))
    and (n.target_cook_id is null or private.can_view_cook(p_user, n.target_cook_id))
    and (
      cardinality(n.actor_ids) = 0
      or exists (select 1 from unnest(n.actor_ids) a where not private.is_blocked(p_user, a))
    );
$$;
revoke execute on function private.can_view_notification(uuid, public.notifications) from public, anon, authenticated;

create or replace function private.visible_notifications(p_user uuid)
returns setof public.notifications
language sql
stable
security definer
set search_path = ''
as $$
  select n.* from public.notifications n
  where n.user_id = p_user and private.can_view_notification(p_user, n);
$$;

create or replace function public.has_unread_notifications()
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
  v_seen timestamptz;
begin
  select s.notifications_seen_at into v_seen from public.user_settings s where s.user_id = v_user;
  -- 先用便宜的條件留下還沒看過的，看不看得到最後才判斷
  return exists (
    select 1
    from (
      select n from public.notifications n
      where n.user_id = v_user and n.read_at is null and (v_seen is null or n.updated_at > v_seen)
      offset 0
    ) u
    where private.can_view_notification(v_user, u.n)
  );
end;
$$;
