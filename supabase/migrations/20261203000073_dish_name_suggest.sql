-- 1-22 菜名建議與想做自動填菜名
-- suggest_dish_names：發紀錄打菜名時的建議（自己做過的在前，再來是字典）
-- dish_name_in_text：從文字（祖先的標題）找字典裡最長的菜名或別名

-- 打菜名時的建議。輸入照 match_terms 的規則正規化；只做包含比對，％、＿、反斜線當一般字元。
-- 先列自己已發佈、沒刪除的紀錄的菜名（最近做的在前），再列字典菜（回 name，短的在前，不含淘汰的）；同名只留一個
create function public.suggest_dish_names(p_query text, p_limit integer default 5)
returns setof text
language sql
stable
security definer
set search_path = ''
as $$
  with q as (
    select private.normalize_term(btrim(coalesce(p_query, ''))) as term
  ),
  mine as (
    select btrim(c.title) as name, 0 as grp, 0 as len,
           max(c.cooked_on) as cooked_on, max(c.published_at) as published_at
    from public.cooks c, q
    where q.term <> ''
      and c.user_id = (select auth.uid())
      and c.status = 'published' and c.deleted_at is null and c.purged_at is null
      and strpos(private.normalize_term(c.title), q.term) > 0
    group by btrim(c.title)
  ),
  dict as (
    select d.name, 1 as grp, length(d.name) as len, null::date as cooked_on, null::timestamptz as published_at
    from public.dishes d, q
    where q.term <> '' and not d.deprecated
      -- like 才用得到 match_terms 的 trigram 索引；名稱與別名正規化後沒有空白，所以不會跨詞比對
      and private.dish_trgm_text(d.match_terms) like
        '%' || replace(replace(replace(q.term, '\', '\\'), '%', '\%'), '_', '\_') || '%'
      and exists (select 1 from unnest(d.match_terms) m where strpos(m, q.term) > 0)
  ),
  merged as (
    select distinct on (private.normalize_term(u.name)) u.*
    from (select * from mine union all select * from dict) u
    order by private.normalize_term(u.name), u.grp
  )
  select m.name
  from merged m
  order by m.grp, m.cooked_on desc nulls last, m.published_at desc nulls last, m.len, m.name
  limit greatest(least(coalesce(p_limit, 5), 20), 0);
$$;

-- 收進想做時從祖先的標題找菜名：正規化後，找出 match_terms 有哪一個詞出現在文字裡，取最長的詞的字典菜（回 name）。
-- 沒有就回 null；不含淘汰的。字典約九百道，逐道比對的時間在 1-22 的 PR 說明裡
create function public.dish_name_in_text(p_text text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  with t as (
    select private.normalize_term(coalesce(p_text, '')) as text
  )
  select d.name
  from public.dishes d
  cross join t
  cross join lateral unnest(d.match_terms) m
  where t.text <> '' and m <> '' and not d.deprecated and strpos(t.text, m) > 0
  order by length(m) desc, length(d.name), d.id
  limit 1;
$$;

revoke execute on function public.suggest_dish_names(text, integer), public.dish_name_in_text(text)
  from public, anon, service_role;
grant execute on function public.suggest_dish_names(text, integer), public.dish_name_in_text(text)
  to authenticated;
