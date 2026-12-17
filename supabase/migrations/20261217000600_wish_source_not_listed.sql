-- 2-95 想做卡不重複寫來源的人（02 C〈誰也想做、誰做過〉；16）
-- 想做是從某個人的紀錄收進來的，卡片上已經寫了「想做 阿美的紅燒肉」，「也想做」「做過」就不再列那個人。
--   private.wish_companion_rows：不列來源紀錄的作者（動態卡片、想做清單、名單面板共用）。
--   private.wish_social：來源是看的人自己的紀錄時，不加「你」。
-- 回傳的欄位不變，和前一版 App 相容。不動資料表。

create or replace function private.wish_companion_rows(p_viewer uuid, p_ids uuid[]) RETURNS TABLE(wish_id uuid, kind text, level text, user_id uuid, display_name text, cook_id uuid, at timestamp with time zone)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  with x as (
    select w.id, w.user_id, w.ancestor_id, w.dish_id, w.source_cook_id from public.wishes w where w.id = any (p_ids) and w.deleted_at is null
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

create or replace function private.wish_social(p_viewer uuid, p_ids uuid[]) RETURNS TABLE(wish_id uuid, also_count integer, also_name text, also_user_ids uuid[], cooked_count integer, cooked_name text, cooked_user_ids uuid[], already_mine boolean, also_names text[], cooked_names text[], you_also boolean, you_cooked boolean)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  with ids as (
    select w.id, w.dish_id, w.ancestor_id
    from public.wishes w
    where w.id = any (p_ids) and w.deleted_at is null and w.user_id <> p_viewer
      -- 從我的紀錄收進來的：卡片上已經寫了「你的」，不再加「你」（自己的紀錄一定看得到）
      and not exists (select 1 from public.cooks sc where sc.id = w.source_cook_id and sc.user_id = p_viewer)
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
