-- 2-97 同一道菜先看來源，再看菜名（02 C〈同一道菜怎麼判斷〉；05、16）
-- 兩筆（紀錄或想做）依序比，有結論就停：
--   1. 來源有任何一個相同（網址、朋友的紀錄、朋友的想做，一路追到源頭）→ 同一道
--   2. 菜名一模一樣（不看空白、標點、全形半形、大小寫）→ 同一道
--   3. 兩邊都有來源，但沒有相同的 → 不同道
--   4. 至少一邊沒有來源：兩個菜名都完全等於字典裡同一道菜的名稱或別名 → 同一道
-- 規則只寫在 private.match_pairs；比對要用的資料先算好放在 private.match_items。
-- public 函式的簽名與回傳欄位都不變，和前一版 App 相容；不動現有資料表的欄位與資料。

---------------------------------------------------------------------------
-- 比對用的資料：每筆發佈的紀錄、每則想做一列
---------------------------------------------------------------------------
-- 放在 private 的表：來源會一路追到看的人看不到的紀錄，不能讓 App 讀到；
-- 也不加在 cooks、wishes 上，回填才不會動到 updated_at（草稿與編輯用它檢查有沒有被別台裝置改過）。
create table private.match_items (
  cook_id uuid unique references public.cooks (id) on delete cascade,
  wish_id uuid unique references public.wishes (id) on delete cascade,
  user_id uuid,
  title_key text,                -- 菜名拿掉空白、標點，統一全形半形與大小寫
  title_dish text,               -- 菜名完全等於哪一道菜的名稱或別名（結尾對到、AI 認的不算）
  source_keys uuid[] not null,   -- 自己的版本或想做，加上追得到的每一個來源（版本、想做、祖先的 ID）
  has_source boolean not null,   -- 追得到網址，或別人的紀錄、想做
  check (num_nonnulls(cook_id, wish_id) = 1)
);
alter table private.match_items enable row level security;
revoke all on private.match_items from public, anon, authenticated, service_role;
create index match_items_source_keys on private.match_items using gin (source_keys);
create index match_items_title_key on private.match_items (title_key) where title_key is not null;
create index match_items_title_dish on private.match_items (title_dish) where title_dish is not null;

create function private.match_title_key(p_title text) returns text
language sql immutable set search_path = ''
as $$
  select nullif(private.clean_dish_title(p_title), '');
$$;

create function private.match_title_dish(p_title text) returns text
language sql stable set search_path = ''
as $$
  select coalesce(private.match_dish(p_title), private.match_dish(private.clean_dish_title(p_title)));
$$;

---------------------------------------------------------------------------
-- 來源怎麼追：版本與想做是節點，往上一層是它的來源
---------------------------------------------------------------------------
-- 同一個版本的紀錄共用來源：「又做了一次」沒附連結，也知道是照哪裡做的。
-- 「用了」（uses）是用到另一批，不是同一道菜，不算來源。
create function private.match_parents(p_ids uuid[]) returns setof uuid
language sql stable set search_path = ''
as $$
  select v.branched_from_version_id from public.versions v
    where v.id = any (p_ids) and v.branched_from_version_id is not null
  union
  select s.ancestor_id from public.cooks c join public.cook_sources s on s.cook_id = c.id
    where c.version_id = any (p_ids) and c.status = 'published' and s.kind = 'ancestor'
  union
  select sc.version_id from public.cooks c
    join public.cook_sources s on s.cook_id = c.id and s.kind in ('continue', 'adopt')
    join public.cooks sc on sc.id = s.source_cook_id
    where c.version_id = any (p_ids) and c.status = 'published' and sc.version_id is not null
  union
  -- 從想做寫出來的紀錄，跟著那則想做的來源
  select c.wish_id from public.cooks c
    where c.version_id = any (p_ids) and c.status = 'published' and c.wish_id is not null
  union
  select w.id from public.cooks c join public.wishes w on w.cooked_cook_id = c.id
    where c.version_id = any (p_ids) and c.status = 'published'
  union
  select w.ancestor_id from public.wishes w where w.id = any (p_ids) and w.ancestor_id is not null
  union
  select w.source_wish_id from public.wishes w where w.id = any (p_ids) and w.source_wish_id is not null
  union
  select sc.version_id from public.wishes w join public.cooks sc on sc.id = w.source_cook_id
    where w.id = any (p_ids) and sc.version_id is not null;
$$;

-- 反過來：哪些版本與想做以這些為來源（來源改了，它們要跟著重算）
create function private.match_children(p_ids uuid[]) returns setof uuid
language sql stable set search_path = ''
as $$
  select v.id from public.versions v where v.branched_from_version_id = any (p_ids)
  union
  select c.version_id from public.cooks sc
    join public.cook_sources s on s.source_cook_id = sc.id and s.kind in ('continue', 'adopt')
    join public.cooks c on c.id = s.cook_id
    where sc.version_id = any (p_ids) and c.status = 'published' and c.version_id is not null
  union
  select c.version_id from public.cooks c
    where c.wish_id = any (p_ids) and c.status = 'published' and c.version_id is not null
  union
  select c.version_id from public.wishes w join public.cooks c on c.id = w.cooked_cook_id
    where w.id = any (p_ids) and c.status = 'published' and c.version_id is not null
  union
  select w.id from public.cooks sc join public.wishes w on w.source_cook_id = sc.id
    where sc.version_id = any (p_ids)
  union
  select w.id from public.wishes w where w.source_wish_id = any (p_ids);
$$;

-- 一路追到源頭（含自己）。走過的不再走，互相接來接去也會停
create function private.match_source_keys(p_ids uuid[]) returns uuid[]
language plpgsql stable set search_path = ''
as $$
declare
  v_all uuid[] := p_ids;
  v_next uuid[] := p_ids;
begin
  loop
    v_next := array(select p.id from private.match_parents(v_next) p(id) where p.id <> all (v_all));
    exit when cardinality(v_next) = 0;
    v_all := v_all || v_next;
  end loop;
  return v_all;
end;
$$;

-- 算不算「有來源」：自己的另一個版本、自己打菜名的想做都不算
create function private.match_has_source(p_keys uuid[], p_user uuid) returns boolean
language sql stable set search_path = ''
as $$
  select exists (select 1 from public.ancestors a where a.id = any (p_keys))
      or exists (select 1 from public.versions v where v.id = any (p_keys) and v.user_id is distinct from p_user)
      or exists (select 1 from public.wishes w where w.id = any (p_keys) and w.user_id is distinct from p_user);
$$;

-- 重算這些版本、想做，和所有接在它們後面的
create function private.refresh_match_items(p_ids uuid[]) returns void
language plpgsql set search_path = ''
as $$
declare
  v_all uuid[] := array(select distinct i.id from unnest(p_ids) i(id) where i.id is not null);
  v_next uuid[] := v_all;
begin
  while cardinality(v_next) > 0 loop
    v_next := array(select c.id from private.match_children(v_next) c(id) where c.id <> all (v_all));
    v_all := v_all || v_next;
  end loop;

  insert into private.match_items as old (cook_id, user_id, title_key, title_dish, source_keys, has_source)
  select c.id, c.user_id, private.match_title_key(c.title), private.match_title_dish(c.title), k.keys,
         private.match_has_source(k.keys, v.user_id)
  from public.versions v
  cross join lateral (select private.match_source_keys(array[v.id]) as keys) k
  join public.cooks c on c.version_id = v.id and c.status = 'published'
  where v.id = any (v_all)
  order by c.id
  on conflict (cook_id) do update set
    user_id = excluded.user_id, title_key = excluded.title_key, title_dish = excluded.title_dish,
    source_keys = excluded.source_keys, has_source = excluded.has_source;

  insert into private.match_items as old (wish_id, user_id, title_key, title_dish, source_keys, has_source)
  select w.id, w.user_id, private.match_title_key(w.title), private.match_title_dish(w.title), k.keys,
         private.match_has_source(k.keys, w.user_id)
  from public.wishes w
  cross join lateral (select private.match_source_keys(array[w.id]) as keys) k
  where w.id = any (v_all)
  order by w.id
  on conflict (wish_id) do update set
    user_id = excluded.user_id, title_key = excluded.title_key, title_dish = excluded.title_dish,
    source_keys = excluded.source_keys, has_source = excluded.has_source;
end;
$$;

---------------------------------------------------------------------------
-- 資料變了就重算（草稿不算，自動存不會觸發）
---------------------------------------------------------------------------
create function private.sync_cook_match() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.refresh_match_items(array[new.version_id, case when tg_op = 'UPDATE' then old.version_id end]);
  return null;
end;
$$;
create trigger sync_cook_match_insert after insert on public.cooks
  for each row when (new.status = 'published') execute function private.sync_cook_match();
create trigger sync_cook_match_update after update on public.cooks
  for each row when (
    new.status = 'published'
    and (old.status, old.version_id, old.title, old.wish_id, old.user_id)
      is distinct from (new.status, new.version_id, new.title, new.wish_id, new.user_id)
  ) execute function private.sync_cook_match();

create function private.sync_cook_source_match() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_row public.cook_sources := case when tg_op = 'DELETE' then old else new end;
begin
  if v_row.kind <> 'uses' then
    perform private.refresh_match_items(array(
      select c.version_id from public.cooks c where c.id = v_row.cook_id and c.status = 'published'
    ));
  end if;
  return null;
end;
$$;
create trigger sync_cook_source_match after insert or update or delete on public.cook_sources
  for each row execute function private.sync_cook_source_match();

create function private.sync_wish_match() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.refresh_match_items(array[new.id] || array(
    select c.version_id from public.cooks c where tg_op = 'UPDATE' and c.id = old.cooked_cook_id
  ));
  return null;
end;
$$;
create trigger sync_wish_match_insert after insert on public.wishes
  for each row execute function private.sync_wish_match();
create trigger sync_wish_match_update after update on public.wishes
  for each row when (
    (old.title, old.user_id, old.ancestor_id, old.source_cook_id, old.source_wish_id, old.cooked_cook_id)
      is distinct from (new.title, new.user_id, new.ancestor_id, new.source_cook_id, new.source_wish_id, new.cooked_cook_id)
  ) execute function private.sync_wish_match();

---------------------------------------------------------------------------
-- 同一道菜的規則：只寫在這裡
---------------------------------------------------------------------------
-- p_items 是要比的那幾筆（草稿沒有列，呼叫的人自己組一筆）；p_users 有給就只和這些人的比。
-- by_source：來源相同；false 是菜名或字典對到。不判斷看不看得到、刪除了沒，由呼叫的函式判斷。
create function private.match_pairs(p_items private.match_items[], p_users uuid[] default null)
returns table(cook_id uuid, wish_id uuid, other_cook_id uuid, other_wish_id uuid, by_source boolean)
language sql stable set search_path = ''
as $$
  with x as materialized (
    select i.* from unnest(p_items) i
  ),
  hit as (
    select x.cook_id as xc, x.wish_id as xw, m.cook_id as mc, m.wish_id as mw, m.user_id, true as src
    from x join private.match_items m on m.source_keys && x.source_keys
    union all
    select x.cook_id, x.wish_id, m.cook_id, m.wish_id, m.user_id, false
    from x join private.match_items m on m.title_key = x.title_key
    union all
    select x.cook_id, x.wish_id, m.cook_id, m.wish_id, m.user_id, false
    from x join private.match_items m on m.title_dish = x.title_dish
    where not (x.has_source and m.has_source)
  )
  select h.xc, h.xw, h.mc, h.mw, bool_or(h.src)
  from hit h
  where (h.xc, h.xw) is distinct from (h.mc, h.mw)
    and (p_users is null or h.user_id = any (p_users))
  group by h.xc, h.xw, h.mc, h.mw;
$$;

revoke execute on function
  private.match_title_key(text), private.match_title_dish(text), private.match_parents(uuid[]), private.match_children(uuid[]),
  private.match_source_keys(uuid[]), private.match_has_source(uuid[], uuid), private.refresh_match_items(uuid[]),
  private.sync_cook_match(), private.sync_cook_source_match(), private.sync_wish_match(),
  private.match_pairs(private.match_items[], uuid[])
  from public, anon, authenticated, service_role;

---------------------------------------------------------------------------
-- 回填現有的紀錄與想做
---------------------------------------------------------------------------
select private.refresh_match_items(
  array(select distinct c.version_id from public.cooks c where c.status = 'published' and c.version_id is not null)
  || array(select w.id from public.wishes w)
);

---------------------------------------------------------------------------
-- 下面的函式改用 match_pairs
---------------------------------------------------------------------------

create or replace function private.rematch_dishes() RETURNS integer
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
declare
  v_count integer := 0;
  v_n integer;
begin
  -- 原版：dish_id 空的、或程式比對出來的（dictionary、suffix），用第一筆發佈的紀錄的菜名重算。
  -- 改了 dish_id 的版本由 sync_version_wishes 帶著跟著它的想做（posts 照原本的觸發器同步）
  with firsts as (
    select distinct on (v.id) v.id, v.dish_id, v.dish_matched_by, c.title
    from public.versions v
    join public.cooks c on c.version_id = v.id and c.status = 'published' and c.purged_at is null
    where v.branched_from_version_id is null
      and (v.dish_id is null or v.dish_matched_by in ('dictionary', 'suffix'))
    order by v.id, c.published_at, c.id
  ), exact as materialized (
    select f.*, private.match_dish(f.title) as exact_id from firsts f
  ), matched as (
    select e.id, e.dish_id as old_id, e.dish_matched_by as old_by,
           coalesce(e.exact_id, private.match_dish_suffix(e.title)) as new_id,
           case when e.exact_id is not null then 'dictionary' else 'suffix' end as new_by
    from exact e
  )
  update public.versions v set dish_id = m.new_id, dish_matched_by = m.new_by
    from matched m
    where v.id = m.id and m.new_id is not null
      and (m.old_id, m.old_by) is distinct from (m.new_id, m.new_by);
  get diagnostics v_n = row_count;
  v_count := v_count + v_n;

  -- 另開的版本跟著原版（自己是 ai、admin 的不動）
  update public.versions b set dish_id = a.dish_id, dish_matched_by = a.dish_matched_by
    from public.versions a
    where b.branched_from_version_id = a.id and a.dish_id is not null
      and (b.dish_id is null or b.dish_matched_by in ('dictionary', 'suffix'))
      and (b.dish_id, b.dish_matched_by) is distinct from (a.dish_id, a.dish_matched_by);
  get diagnostics v_n = row_count;
  v_count := v_count + v_n;

  -- 想做：來源版本有一道菜的跟著來源（還空著的補上；已經跟著的由觸發器同步）
  update public.wishes w set dish_id = v.dish_id
    from public.cooks c
    join public.versions v on v.id = c.version_id
    where w.source_cook_id = c.id and v.dish_id is not null and w.dish_id is distinct from v.dish_id;
  get diagnostics v_n = row_count;
  v_count := v_count + v_n;

  -- 其他照自己的菜名重算：沒有來源紀錄，或來源版本還沒有一道菜
  with candidates as (
    select w.id, w.dish_id, w.title
    from public.wishes w
    where w.source_cook_id is null
       or not exists (
         select 1 from public.cooks c join public.versions v on v.id = c.version_id
         where c.id = w.source_cook_id and v.dish_id is not null
       )
  ), matched as (
    select c.id, c.dish_id as old_id,
           coalesce(private.match_dish(c.title), private.match_dish_suffix(c.title)) as new_id
    from candidates c
  )
  update public.wishes w set dish_id = m.new_id
    from matched m
    where w.id = m.id and m.new_id is not null and m.new_id is distinct from m.old_id;
  get diagnostics v_n = row_count;

  -- 同一道菜的比對：菜名完全等於哪一道菜，照新的字典重算
  update private.match_items i set title_dish = n.title_dish
    from (
      select m.cook_id, m.wish_id, private.match_title_dish(coalesce(c.title, w.title)) as title_dish
      from private.match_items m
      left join public.cooks c on c.id = m.cook_id
      left join public.wishes w on w.id = m.wish_id
    ) n
    where (i.cook_id = n.cook_id or i.wish_id = n.wish_id) and i.title_dish is distinct from n.title_dish;
  return v_count + v_n;
end;
$$;

create or replace function private.cook_friend_entries(p_viewer uuid, p_cook_ids uuid[]) RETURNS TABLE(cook_id uuid, friend_id uuid, entry_id uuid, on_date date)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  -- 直接好友（不含封鎖）。好友的紀錄看不看得到 = 已發佈、可見範圍是好友、沒刪除，和 can_view_cook 對好友的判斷相同；
  -- 這裡直接寫條件，不對每一筆呼叫函式（一頁 20 張卡 × 50 位好友時，逐筆呼叫是主要的時間）
  with fr as materialized (
    select f.id from private.friend_ids(p_viewer) f(id) where not private.is_blocked(p_viewer, f.id)
  ),
  fc as (
    select c.id, c.user_id
    from public.cooks c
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
    select p.cook_id as card_id, c.id as entry_id, c.user_id as friend_id, c.cooked_on
    from private.match_pairs(
      array(select m from private.match_items m join fc on fc.id = m.cook_id),
      array(select fr.id from fr)
    ) p
    join public.cooks c on c.id = p.other_cook_id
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

create or replace function private.cook_my_entries(p_viewer uuid, p_cook_ids uuid[]) RETURNS TABLE(cook_id uuid, relation text, entry_kind text, entry_id uuid, on_date date)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  with fc as (
    select c.id from public.cooks c
    where c.id = any(p_cook_ids) and c.user_id <> p_viewer
  ),
  my as (
    select m.id, m.cooked_on
    from public.cooks m
    where m.user_id = p_viewer and m.status = 'published' and m.deleted_at is null and m.purged_at is null
  ),
  pair as materialized (
    select p.* from private.match_pairs(
      array(select m from private.match_items m join fc on fc.id = m.cook_id), array[p_viewer]
    ) p
  )
  -- 同一道菜
  select p.cook_id, 'same_dish', 'cook', my.id, my.cooked_on
  from pair p join my on my.id = p.other_cook_id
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
      or exists (select 1 from pair p where p.cook_id = fc.id and p.other_wish_id = w.id)
    );
$$;

-- relation：from_this 從這筆收進來的；same_dish 同一個來源（「已在想做」）；
-- same_name 菜名或字典對到、來源不同或沒有來源（仍可以「我也想做」收這一個做法）。前一版 App 把 same_name 當成 same_dish
create or replace function private.cook_my_wish(p_viewer uuid, p_cook_ids uuid[]) RETURNS TABLE(cook_id uuid, wish_id uuid, relation text, added_at timestamp with time zone)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  with fc as (
    select c.id from public.cooks c
    where c.id = any(p_cook_ids) and c.user_id <> p_viewer
  ),
  pair as materialized (
    select p.cook_id, p.other_wish_id as wish_id, p.by_source
    from private.match_pairs(
      array(select m from private.match_items m join fc on fc.id = m.cook_id), array[p_viewer]
    ) p
    where p.other_wish_id is not null
  )
  select distinct on (p.cook_id)
    p.cook_id,
    w.id,
    case when w.source_cook_id = p.cook_id then 'from_this' when p.by_source then 'same_dish' else 'same_name' end,
    w.created_at
  from pair p
  join public.wishes w on w.id = p.wish_id and w.user_id = p_viewer and w.deleted_at is null
  -- 還沒做過：沒有標成做過了，寫出的紀錄也不在了（和「我們之間」的算法相同）
  where w.done_at is null
    and not exists (
      select 1 from public.cooks ck
      where ck.id = w.cooked_cook_id
        and ck.status = 'published' and ck.deleted_at is null and ck.purged_at is null
    )
  order by p.cook_id, coalesce(w.source_cook_id = p.cook_id, false) desc, p.by_source desc, w.created_at desc, w.id desc;
$$;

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
  -- 每個人留最近一筆看得到的。好友直接比可見範圍；其他人要場地是我或我的好友，再交給 can_view_cook
  cooks as (
    select distinct on (x.id, c.user_id) x.id as wish_id, c.user_id, c.id as cook_id, coalesce(c.published_at, c.created_at) as at
    from pair g
    join x on x.id = g.wish_id
    join public.cooks c on c.id = g.other_cook_id
    join public.versions v on v.id = c.version_id
    where c.status = 'published' and c.deleted_at is null and c.purged_at is null
      and c.user_id is not null and c.user_id <> p_viewer and c.user_id <> x.user_id
      and case
        when c.user_id in (select fr.id from fr) then c.visibility = 'friends'
        else (v.venue_user_id = p_viewer or v.venue_user_id in (select fr.id from fr)) and private.can_view_cook(p_viewer, c.id)
      end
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

create or replace function private.wish_social(p_viewer uuid, p_ids uuid[]) RETURNS TABLE(wish_id uuid, also_count integer, also_name text, also_user_ids uuid[], cooked_count integer, cooked_name text, cooked_user_ids uuid[], already_mine boolean, also_names text[], cooked_names text[], you_also boolean, you_cooked boolean)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  with pair as materialized (
    -- 我的想做與紀錄裡，和這幾則是同一道菜的
    select p.* from private.match_pairs(
      array(select m from private.match_items m where m.wish_id = any (p_ids)), array[p_viewer]
    ) p
  ),
  ids as (
    select w.id
    from public.wishes w
    where w.id = any (p_ids) and w.deleted_at is null and w.user_id <> p_viewer
      -- 從我的紀錄收進來的：卡片上已經寫了「你的」，不再加「你」（自己的紀錄一定看得到）
      and not exists (select 1 from public.cooks sc where sc.id = w.source_cook_id and sc.user_id = p_viewer)
  ),
  my_w as (
    select g.wish_id, (m.cooked_cook_id is not null or m.done_at is not null) as done
    from pair g
    join ids on ids.id = g.wish_id
    join public.wishes m on m.id = g.other_wish_id
    where m.user_id = p_viewer and m.deleted_at is null
  ),
  my_c as (
    select distinct ids.id
    from pair g
    join ids on ids.id = g.wish_id
    join public.cooks c on c.id = g.other_cook_id
    where c.user_id = p_viewer and c.status = 'published' and c.deleted_at is null and c.purged_at is null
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
    -- 「已在想做」只看來源：同名但來源不同的，仍可以再收
    exists (
      select 1 from pair g
      join public.wishes m on m.id = g.other_wish_id
      where g.wish_id = i.id and g.by_source and m.user_id = p_viewer and m.deleted_at is null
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

drop function private.wish_group_pairs_dish(uuid[]);
drop function if exists private.wish_group_pairs(uuid[]);

create or replace function public.look_invite_suggestions(p_wish_id uuid DEFAULT NULL::uuid, p_cook_id uuid DEFAULT NULL::uuid) RETURNS TABLE(friend_id uuid, reason text)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
  v_cook public.cooks;
  v_wish public.wishes;
  v_keys uuid[];
  v_title text;
  v_item private.match_items;
begin
  if p_cook_id is not null then
    select * into v_cook from public.cooks c where c.id = p_cook_id and c.user_id = v_user and c.deleted_at is null;
  end if;
  -- 草稿掛的想做（自己沒刪除的）；沒傳 p_wish_id 就用草稿記著的
  select * into v_wish from public.wishes w
  where w.user_id = v_user and w.deleted_at is null and w.id = coalesce(p_wish_id, v_cook.wish_id);
  if v_cook.id is null and v_wish.id is null then
    return;
  end if;

  -- 草稿還沒有比對的資料，當場組一筆：菜名看這篇的（還沒寫就用想做的），來源看這篇、這個版本與掛著的想做
  v_keys := private.match_source_keys(array_remove(array[v_cook.version_id, v_wish.id], null) || array(
    select coalesce(s.ancestor_id, sc.version_id)
    from public.cook_sources s
    left join public.cooks sc on sc.id = s.source_cook_id
    where s.cook_id = v_cook.id and s.kind <> 'uses' and coalesce(s.ancestor_id, sc.version_id) is not null
  ));
  v_title := coalesce(nullif(btrim(v_cook.title), ''), v_wish.title);
  v_item.cook_id := v_cook.id;
  v_item.wish_id := case when v_cook.id is null then v_wish.id end;
  v_item.user_id := v_user;
  v_item.title_key := private.match_title_key(v_title);
  v_item.title_dish := private.match_title_dish(v_title);
  v_item.source_keys := v_keys;
  v_item.has_source := private.match_has_source(v_keys, v_user);

  return query
  with pair as materialized (
    select p.* from private.match_pairs(array[v_item], array(select private.friend_ids(v_user))) p
  ),
  source as (
    select sw.user_id as id
    from public.wishes sw
    where v_wish.source_wish_id is not null and sw.id = v_wish.source_wish_id
      and sw.deleted_at is null and sw.shared_to_feed
      and private.is_friend(v_user, sw.user_id) and private.can_view_post(v_user, sw.id)
  ),
  -- 已經做過這道的朋友（以呼叫者看得到的紀錄為準）
  done as (
    select distinct ck.user_id as id
    from pair p
    join public.cooks ck on ck.id = p.other_cook_id
    where ck.user_id <> v_user and ck.status = 'published' and ck.deleted_at is null and ck.purged_at is null
      and private.is_friend(v_user, ck.user_id) and private.can_view_cook(v_user, ck.id)
  ),
  also as (
    -- 同一則想做（掛著的想做）也想做的朋友
    select r.user_id as id
    from private.wish_companion_rows(v_user, array[v_wish.id]) r
    where v_wish.id is not null and r.kind = 'also' and r.user_id is not null and private.is_friend(v_user, r.user_id)
    union
    -- 同一道菜、分享到動態、還沒做過的想做
    select w.user_id
    from pair p
    join public.wishes w on w.id = p.other_wish_id
    where w.user_id <> v_user and w.deleted_at is null and w.shared_to_feed and w.done_at is null
      and not exists (
        select 1 from public.cooks ck
        where ck.id = w.cooked_cook_id and ck.status = 'published' and ck.deleted_at is null and ck.purged_at is null
      )
      and private.is_friend(v_user, w.user_id) and private.can_view_post(v_user, w.id)
  )
  select s.id, 'source'::text from source s
  union all
  select a.id, 'also'::text from also a
  where not exists (select 1 from source s where s.id = a.id)
    and not exists (select 1 from done d where d.id = a.id);
end;
$$;

create or replace function public.shared_dishes(p_user_id uuid, p_kind text DEFAULT NULL::text, p_limit integer DEFAULT NULL::integer, p_before jsonb DEFAULT NULL::jsonb) RETURNS TABLE(kind text, dish_key text, dish_name text, their_cook_id uuid, their_wish_id uuid, their_thumb_path text, their_thumb_url text, my_cook_id uuid, my_wish_id uuid, my_thumb_path text, my_thumb_url text, latest_at timestamp with time zone, their_at timestamp with time zone, my_at timestamp with time zone, their_excerpt text, my_excerpt text, their_share_text text, my_note text, their_marked_only boolean, my_marked_only boolean, their_ancestor jsonb, my_ancestor jsonb, their_source_cook_id uuid, my_source_cook_id uuid)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
  v_kinds constant text[] := array['both_cooked', 'i_cooked_they_want', 'they_cooked_i_want', 'both_want'];
begin
  if not private.can_open_person(v_user, p_user_id) then
    return;
  end if;

  return query
  with item as materialized (
    -- 紀錄：已發佈、沒刪除；他的要我看得到
    select c.id as key, c.user_id = v_user as mine, true as done, c.id as cook_id, null::uuid as wish_id,
           c.title, c.published_at as at,
           array(select s.ancestor_id from public.cook_sources s where s.cook_id = c.id and s.kind = 'ancestor') as ancestor_ids
    from public.cooks c
    where c.user_id in (v_user, p_user_id)
      and c.status = 'published' and c.deleted_at is null and c.purged_at is null
      and (c.user_id = v_user or private.can_view_cook(v_user, c.id))
    union all
    -- 想做：我的全部（含沒分享的）；他的只有分享中的。
    -- 做過了＝寫出的紀錄還在，或標成做過了；寫出的紀錄我看得到時，這一筆就用那筆紀錄
    select w.id, w.user_id = v_user, ck.id is not null or w.done_at is not null,
           case when ck.id is not null and (w.user_id = v_user or private.can_view_cook(v_user, ck.id)) then ck.id end,
           w.id, w.title, w.created_at,
           case when w.ancestor_id is null then '{}'::uuid[] else array[w.ancestor_id] end
    from public.wishes w
    left join public.cooks ck on ck.id = w.cooked_cook_id
      and ck.status = 'published' and ck.deleted_at is null and ck.purged_at is null
    where w.user_id in (v_user, p_user_id) and w.deleted_at is null
      and (w.user_id = v_user or (w.shared_to_feed and private.can_view_post(v_user, w.id)))
  ),
  -- 他的一筆和我的一筆兩兩比（規則見 match_pairs）。不照一道菜分組：和中間那筆都像的兩筆，來源可能不同
  pair as materialized (
    select t.key as t_key, m.key as m_key,
           case when t.done and m.done then 1 when m.done then 2 when t.done then 3 else 4 end as rank,
           t.cook_id as t_cook, t.wish_id as t_wish, t.title as t_title, t.ancestor_ids as t_ancestors, t.at as t_at,
           m.cook_id as m_cook, m.wish_id as m_wish, m.ancestor_ids as m_ancestors, m.at as m_at
    from private.match_pairs(
      array(
        select mi from private.match_items mi
        join item i on i.mine and i.key = coalesce(mi.wish_id, mi.cook_id)
      ),
      array[p_user_id]
    ) p
    join item m on m.mine and m.key = coalesce(p.wish_id, p.cook_id)
    join item t on not t.mine and t.key = coalesce(p.other_wish_id, p.other_cook_id)
  ),
  -- 先挑誰：都做過 → 他想做、我做過 → 我想做、他做過 → 都想做；同一組裡有紀錄的優先，再挑最近的
  ordered as materialized (
    select p.*, row_number() over (
      order by p.rank, (p.t_cook is null), (p.m_cook is null), greatest(p.t_at, p.m_at) desc, least(p.t_at, p.m_at) desc, p.t_key desc, p.m_key desc
    ) as ord
    from pair p
  ),
  -- 一道菜只出現一次：和這一對的任何一邊是同一道菜的，有排更前面的就讓它
  t_best as (select o.t_key, min(o.ord) as ord, max(o.t_at) as t_at from ordered o group by o.t_key),
  m_best as (select o.m_key, min(o.ord) as ord, max(o.m_at) as m_at from ordered o group by o.m_key),
  near_m as (
    select o.m_key, min(b.ord) as ord, max(b.t_at) as latest from ordered o join t_best b on b.t_key = o.t_key group by o.m_key
  ),
  near_t as (
    select o.t_key, min(b.ord) as ord, max(b.m_at) as latest from ordered o join m_best b on b.m_key = o.m_key group by o.t_key
  ),
  deduped as (
    -- 想做和它寫出的紀錄會給出同一對，只列一次
    select distinct on (coalesce(o.t_cook, o.t_wish), coalesce(o.m_cook, o.m_wish))
      o.*, greatest(nm.latest, nt.latest) as latest, o.t_key::text || ':' || o.m_key::text as gkey
    from ordered o
    join near_m nm on nm.m_key = o.m_key
    join near_t nt on nt.t_key = o.t_key
    where o.ord = least(nm.ord, nt.ord)
    order by coalesce(o.t_cook, o.t_wish), coalesce(o.m_cook, o.m_wish), o.ord
  ),
  -- 游標之後的、要的那一組，每組各自從最新的數起
  ranked as (
    select d.*, row_number() over (partition by d.rank order by d.latest desc, d.gkey) as rn
    from deduped d
    where (p_kind is null or v_kinds[d.rank] = p_kind)
      and (p_before is null
        or d.latest < (p_before ->> 'at')::timestamptz
        or (d.latest = (p_before ->> 'at')::timestamptz and d.gkey > (p_before ->> 'key')))
  )
  select
    v_kinds[d.rank],
    d.gkey,
    d.t_title,
    d.t_cook,
    case when d.t_cook is null then d.t_wish end,
    tp.thumb_path,
    case when tp.thumb_path is null then (
      select a.thumbnail_url from public.ancestors a
      where a.id = any (d.t_ancestors) and a.thumbnail_url is not null order by a.id limit 1
    ) end,
    d.m_cook,
    case when d.m_cook is null then d.m_wish end,
    mp.thumb_path,
    case when mp.thumb_path is null then (
      select a.thumbnail_url from public.ancestors a
      where a.id = any (d.m_ancestors) and a.thumbnail_url is not null order by a.id limit 1
    ) end,
    d.latest,
    coalesce(tc.published_at, tw.created_at),
    coalesce(mc.published_at, mw.created_at),
    private.body_excerpt(tc.body),
    private.body_excerpt(mc.body),
    tw.share_text,
    mw.note,
    d.t_cook is null and d.rank in (1, 3),
    d.m_cook is null and d.rank in (1, 2),
    -- 祖先：參考了好幾個網址時，先挑兩邊都有的那一個，再挑有縮圖的
    (select to_jsonb(a) from public.ancestors a where a.id = any (d.t_ancestors)
      order by a.id <> all (d.m_ancestors), a.thumbnail_url is null, a.id limit 1),
    (select to_jsonb(a) from public.ancestors a where a.id = any (d.m_ancestors)
      order by a.id <> all (d.t_ancestors), a.thumbnail_url is null, a.id limit 1),
    -- 想做的來源紀錄：看得到才給
    (select sc.id from public.cooks sc
      where sc.id = tw.source_cook_id and sc.status = 'published' and sc.deleted_at is null and sc.purged_at is null
        and (sc.user_id = v_user or private.can_view_cook(v_user, sc.id))),
    (select sc.id from public.cooks sc
      where sc.id = mw.source_cook_id and sc.status = 'published' and sc.deleted_at is null and sc.purged_at is null
        and (sc.user_id = v_user or private.can_view_cook(v_user, sc.id)))
  from ranked d
  left join public.cooks tc on tc.id = d.t_cook
  left join public.cooks mc on mc.id = d.m_cook
  -- 想做只在那一邊沒有紀錄時才讀（和回傳的 wish_id 一致）
  left join public.wishes tw on tw.id = d.t_wish and d.t_cook is null
  left join public.wishes mw on mw.id = d.m_wish and d.m_cook is null
  left join lateral (
    select ph.thumb_path from public.photos ph
    where ph.owner_type = 'cook' and ph.owner_id = d.t_cook
    order by ph.sort_order limit 1
  ) tp on true
  left join lateral (
    select ph.thumb_path from public.photos ph
    where ph.owner_type = 'cook' and ph.owner_id = d.m_cook
    order by ph.sort_order limit 1
  ) mp on true
  where p_limit is null or d.rn <= p_limit
  order by d.rank, d.latest desc, d.gkey;
end;
$$;
