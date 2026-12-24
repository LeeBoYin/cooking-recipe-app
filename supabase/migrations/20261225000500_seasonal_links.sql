-- 食材的延伸閱讀（2-146；03〈找延伸閱讀〉、05 SeasonalLink、16 第五、六、九節）
-- 每月 25 日 08:30 替下個月的每樣當季食材排一個任務，background-jobs 請 Claude 找文章、程式檢查後存起來。
-- 只存標題與網址。使用者只從已發佈的時節卡讀得到，管理員可以拿掉或放回。

---------------------------------------------------------------------------
-- 1. 資料表與任務種類
---------------------------------------------------------------------------
create table public.seasonal_links (
  id uuid primary key default private.uuid_v7() check (private.is_uuid_v7(id)),
  year smallint not null check (year between 2026 and 2100),   -- 台灣的年月；比草稿早建立，所以不設外鍵
  month smallint not null check (month between 1 and 12),
  item_name text not null check (btrim(item_name) <> ''),      -- 字典 items 的 name
  url text not null check (url ~ '^https://' and char_length(url) <= 1000),
  title text not null check (btrim(title) <> '' and char_length(title) <= 200),
  source text not null check (source in ('fae', 'kmweb', 'agriharvest', 'newsmarket', 'foodnext', 'smiletaiwan')),
  published_month text check (published_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  position smallint not null check (position between 1 and 3),
  hidden_at timestamptz,                                       -- 管理員拿掉的時間；放回來就清空
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (year, month, item_name, url)
);
create index seasonal_links_hidden on public.seasonal_links (url) where hidden_at is not null;
create trigger set_timestamps before update on public.seasonal_links
  for each row execute function private.set_timestamps();
alter table public.seasonal_links enable row level security;
revoke all on public.seasonal_links from anon, authenticated;

alter table public.background_jobs drop constraint background_jobs_kind_check;
alter table public.background_jobs
  add constraint background_jobs_kind_check
  check (kind in ('organize_cook', 'compare_versions', 'storage_cleanup', 'push', 'seasonal_calendar', 'seasonal_draft', 'seasonal_links', 'dish_review'));

---------------------------------------------------------------------------
-- 2. 網站名單（和 background-jobs/seasonal-links.ts 的 SITES 一樣）：不是 https 或不在名單上回 null
---------------------------------------------------------------------------
create function private.seasonal_link_source(p_url text)
returns text
language sql
immutable
set search_path = ''
as $$
  select s.source
  from (values
    ('fae', 'fae\.moa\.gov\.tw', ''),
    ('kmweb', 'kmweb\.moa\.gov\.tw', ''),
    ('agriharvest', 'agriharvest\.tw', ''),
    ('newsmarket', 'newsmarket\.com\.tw', '/blog'),
    ('foodnext', 'foodnext\.net', ''),
    ('smiletaiwan', 'smiletaiwan\.cw\.com\.tw', '')
  ) as s(source, host, path)
  where p_url ~ ('^https://([A-Za-z0-9-]+\.)*' || s.host || s.path || '([/?#]|$)');
$$;
revoke execute on function private.seasonal_link_source(text) from public, anon, authenticated;

---------------------------------------------------------------------------
-- 3. 排任務：下個月的當季食材一樣一個，已經有文章的不排
---------------------------------------------------------------------------
-- AI 關閉或預算用完時不排，直接沿用上個月的文章。
-- 測試專案不自動找（省搜尋費），要驗的時候手動排一樣；從背景工作的網址認出是哪個專案
create function private.enqueue_seasonal_links(p_now timestamptz default now())
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_next date := (date_trunc('month', p_now at time zone 'Asia/Taipei') + interval '1 month')::date;
  v_prev date := (v_next - interval '1 month')::date;
  v_year integer := extract(year from v_next);
  v_month integer := extract(month from v_next);
  v_items text[];
begin
  if exists (
    select 1 from vault.decrypted_secrets s
    where s.name = 'background_jobs_url' and s.decrypted_secret like '%usnsgpcutztcmnjbqopg%') then
    return;
  end if;

  select array_agg(x.item ->> 'name' order by x.ord) into v_items
  from public.dict_calendar c, jsonb_array_elements(c.data -> 'items') with ordinality as x(item, ord)
  where x.item -> 'months' @> to_jsonb(v_month)
    and not exists (
      select 1 from public.seasonal_links l
      where l.year = v_year and l.month = v_month and l.item_name = x.item ->> 'name');

  if not coalesce((select c.ai_enabled from public.app_config c), false)
     or private.ai_budget_state(p_now) ->> 'state' = 'exhausted' then
    insert into public.seasonal_links (year, month, item_name, url, title, source, published_month, position)
    select v_year, v_month, l.item_name, l.url, l.title, l.source, l.published_month, l.position
    from public.seasonal_links l
    where l.year = extract(year from v_prev) and l.month = extract(month from v_prev) and l.item_name = any (v_items)
      and not exists (select 1 from public.seasonal_links h where h.url = l.url and h.hidden_at is not null);
    return;
  end if;

  insert into public.background_jobs (kind, dedupe_key, payload)
  select 'seasonal_links', to_char(v_next, 'YYYY-MM') || ':' || i.name,
    jsonb_build_object('year', v_year, 'month', v_month, 'item', i.name)
  from unnest(v_items) as i(name)
  on conflict (kind, dedupe_key) where status in ('pending', 'running') do nothing;
end;
$$;
revoke execute on function private.enqueue_seasonal_links(timestamptz) from public, anon, authenticated, service_role;

---------------------------------------------------------------------------
-- 4. 背景工作：一樣食材要用的資料、寫回文章
---------------------------------------------------------------------------
create function public.seasonal_links_context(p_job uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_payload jsonb;
  v_year integer;
  v_month integer;
  v_prev date;
  v_item jsonb;
begin
  select j.payload into v_payload from public.background_jobs j
    where j.id = p_job and j.kind = 'seasonal_links' and j.status = 'running';
  if not found then
    raise exception 'job_not_running' using errcode = 'P0002';
  end if;
  v_year := (v_payload ->> 'year')::integer;
  v_month := (v_payload ->> 'month')::integer;
  v_prev := (make_date(v_year, v_month, 1) - interval '1 month')::date;
  select x into v_item
  from public.dict_calendar c, jsonb_array_elements(c.data -> 'items') x
  where x ->> 'name' = v_payload ->> 'item' and x -> 'months' @> to_jsonb(v_month)
  limit 1;
  -- 已經有文章，或排了之後字典拿掉這樣食材：沒有事要做
  if v_item is null or exists (
    select 1 from public.seasonal_links l
    where l.year = v_year and l.month = v_month and l.item_name = v_payload ->> 'item') then
    return jsonb_build_object('exists', true);
  end if;

  return jsonb_build_object(
    'exists', false,
    'ai_enabled', coalesce((select c.ai_enabled from public.app_config c), false),
    'name', v_item ->> 'name',
    'aliases', coalesce((select to_jsonb(i.aliases) from public.dict_ingredients i where i.id = v_item ->> 'ingredientId'), '[]'::jsonb),
    'group', v_item ->> 'group',
    'month', v_month,
    'previous', coalesce((
      select jsonb_agg(jsonb_build_object('url', l.url, 'title', l.title, 'published_month', l.published_month) order by l.position, l.id)
      from public.seasonal_links l
      where l.year = extract(year from v_prev) and l.month = extract(month from v_prev) and l.item_name = v_item ->> 'name'
        and not exists (select 1 from public.seasonal_links h where h.url = l.url and h.hidden_at is not null)
    ), '[]'::jsonb),
    'hidden', coalesce((
      select jsonb_agg(distinct l.url) from public.seasonal_links l where l.hidden_at is not null
    ), '[]'::jsonb)
  );
end;
$$;
revoke execute on function public.seasonal_links_context(uuid) from public, anon, authenticated;
grant execute on function public.seasonal_links_context(uuid) to service_role;

-- p_links：[{url, title, published_month}]，照順序，可以是空的。不合格的略過；已經有文章就不覆蓋。回傳存了幾篇
create function public.complete_seasonal_links(p_job uuid, p_links jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payload jsonb;
  v_year integer;
  v_month integer;
  v_item text;
  v_count integer := 0;
begin
  select j.payload into v_payload from public.background_jobs j
    where j.id = p_job and j.kind = 'seasonal_links' and j.status = 'running' for update;
  if not found then
    raise exception 'job_not_running' using errcode = 'P0002';
  end if;
  v_year := (v_payload ->> 'year')::integer;
  v_month := (v_payload ->> 'month')::integer;
  v_item := v_payload ->> 'item';

  if not exists (
    select 1 from public.seasonal_links l where l.year = v_year and l.month = v_month and l.item_name = v_item) then
    insert into public.seasonal_links (year, month, item_name, url, title, source, published_month, position)
    select v_year, v_month, v_item, r.url, r.title, r.source, r.published_month, r.n
    from (
      select u.*, row_number() over (order by u.ord) as n
      from (
        select distinct on (x.link ->> 'url')
          x.link ->> 'url' as url,
          left(btrim(x.link ->> 'title'), 200) as title,
          private.seasonal_link_source(x.link ->> 'url') as source,
          case when x.link ->> 'published_month' ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then x.link ->> 'published_month' end as published_month,
          x.ord
        from jsonb_array_elements(coalesce(p_links, '[]'::jsonb)) with ordinality as x(link, ord)
        order by x.link ->> 'url', x.ord
      ) u
      where u.source is not null and u.title <> '' and char_length(u.url) <= 1000
        and not exists (select 1 from public.seasonal_links h where h.url = u.url and h.hidden_at is not null)
    ) r
    where r.n <= 3;
    get diagnostics v_count = row_count;
  end if;
  update public.background_jobs set status = 'done', last_error = null, locked_at = null where id = p_job;
  return v_count;
end;
$$;
revoke execute on function public.complete_seasonal_links(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.complete_seasonal_links(uuid, jsonb) to service_role;

---------------------------------------------------------------------------
-- 5. 時節卡的內頁多回延伸閱讀（拿掉的不回，一樣最多 3 篇）
---------------------------------------------------------------------------
drop function public.seasonal_card_page(integer, integer);
CREATE FUNCTION public.seasonal_card_page(p_year integer, p_month integer) RETURNS TABLE(post_id uuid, year integer, month integer, title text, body text, published_at timestamp with time zone, days jsonb, holidays jsonb, long_weekends jsonb, has_prev boolean, has_next boolean, links jsonb)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_card public.seasonal_cards;
  v_first date;
  v_last date;
begin
  perform private.require_active_user();
  select * into v_card from public.seasonal_cards c
    where c.year = p_year and c.month = p_month and c.status = 'published';
  if not found then
    return;
  end if;
  v_first := make_date(v_card.year, v_card.month, 1);
  v_last := (v_first + interval '1 month')::date - 1;

  return query
  select
    v_card.id, v_card.year::integer, v_card.month::integer, v_card.title, v_card.body, v_card.published_at,
    coalesce((
      select jsonb_agg(jsonb_build_object(
          'date', d.date, 'solar_term', d.solar_term, 'solar_term_at', d.solar_term_at,
          'lunar_month', d.lunar_month, 'lunar_day', d.lunar_day, 'lunar_leap', d.lunar_leap,
          'day_off', d.day_off, 'note', d.note) order by d.date)
      from public.calendar_days d where d.date between v_first and v_last
    ), '[]'::jsonb),
    coalesce((
      select jsonb_agg(jsonb_build_object('id', h.holiday_id, 'date', h.date, 'solar_term_at', h.solar_term_at) order by h.date, h.holiday_id)
      from private.calendar_holidays(v_first, v_last) h
    ), '[]'::jsonb),
    coalesce((
      select jsonb_agg(jsonb_build_object('start', w.start_date, 'end', w.end_date, 'notes', to_jsonb(w.notes)) order by w.start_date)
      from private.calendar_long_weekends(v_first, v_last) w
    ), '[]'::jsonb),
    exists (
      select 1 from public.seasonal_cards c where c.status = 'published'
        and make_date(c.year, c.month, 1) = (v_first - interval '1 month')::date),
    exists (
      select 1 from public.seasonal_cards c where c.status = 'published'
        and make_date(c.year, c.month, 1) = (v_first + interval '1 month')::date),
    coalesce((
      select jsonb_agg(jsonb_build_object(
          'item_name', l.item_name, 'title', l.title, 'url', l.url, 'source', l.source, 'published_month', l.published_month)
          order by l.item_name, l.n)
      from (
        select k.*, row_number() over (partition by k.item_name order by k.position, k.id) as n
        from public.seasonal_links k
        where k.year = v_card.year and k.month = v_card.month and k.hidden_at is null
      ) l
      where l.n <= 3
    ), '[]'::jsonb);
end;
$$;
revoke execute on function public.seasonal_card_page(integer, integer) from public, anon;
grant execute on function public.seasonal_card_page(integer, integer) to authenticated, service_role;

---------------------------------------------------------------------------
-- 6. 後台：清單帶延伸閱讀（拿掉的也列），拿掉與放回
---------------------------------------------------------------------------
drop function public.admin_list_seasonal_cards(uuid);
create function public.admin_list_seasonal_cards(p_admin uuid)
returns table (
  id uuid,
  year smallint,
  month smallint,
  status text,
  source text,
  title text,
  body text,
  edited_at timestamptz,
  published_at timestamptz,
  holidays jsonb,
  long_weekends jsonb,
  links jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.assert_admin(p_admin);
  return query
  select c.id, c.year, c.month, c.status, c.source, c.title, c.body, c.edited_at, c.published_at,
    coalesce((
      select jsonb_agg(jsonb_build_object('id', h.holiday_id, 'date', h.date) order by h.date, h.holiday_id)
      from private.calendar_holidays(make_date(c.year, c.month, 1), (make_date(c.year, c.month, 1) + interval '1 month')::date - 1) h
    ), '[]'::jsonb),
    coalesce((
      select jsonb_agg(jsonb_build_object('start', w.start_date, 'end', w.end_date, 'notes', to_jsonb(w.notes)) order by w.start_date)
      from private.calendar_long_weekends(make_date(c.year, c.month, 1), (make_date(c.year, c.month, 1) + interval '1 month')::date - 1) w
    ), '[]'::jsonb),
    coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', l.id, 'item_name', l.item_name, 'title', l.title, 'url', l.url, 'source', l.source,
          'published_month', l.published_month, 'hidden', l.hidden_at is not null)
          order by l.item_name, l.position, l.id)
      from public.seasonal_links l where l.year = c.year and l.month = c.month
    ), '[]'::jsonb)
  from public.seasonal_cards c
  order by c.year desc, c.month desc;
end;
$$;
revoke execute on function public.admin_list_seasonal_cards(uuid) from public, anon, authenticated;
grant execute on function public.admin_list_seasonal_cards(uuid) to service_role;

create function public.admin_set_seasonal_link_hidden(p_admin uuid, p_id uuid, p_hidden boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.seasonal_links;
begin
  perform private.assert_admin(p_admin);
  if p_hidden is null then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  select * into v_row from public.seasonal_links l where l.id = p_id for update;
  if not found then
    raise exception 'seasonal_link_not_found' using errcode = 'P0002';
  end if;
  if (v_row.hidden_at is not null) = p_hidden then
    return;
  end if;
  update public.seasonal_links l set hidden_at = case when p_hidden then now() end where l.id = p_id;
  perform private.audit_admin(p_admin, case when p_hidden then 'seasonal_link.hide' else 'seasonal_link.restore' end, 'seasonal_link', p_id::text,
    jsonb_build_object('month', v_row.year || '-' || lpad(v_row.month::text, 2, '0'), 'item', v_row.item_name, 'title', v_row.title));
end;
$$;
revoke execute on function public.admin_set_seasonal_link_hidden(uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.admin_set_seasonal_link_hidden(uuid, uuid, boolean) to service_role;

---------------------------------------------------------------------------
-- 7. 產品事件
---------------------------------------------------------------------------
-- 產品事件白名單加點延伸閱讀（和 packages/core 一致，有測試比對）
create or replace function private.product_event_names()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['app.open', 'screen.view', 'cook.start', 'cook.photos_picked', 'cook.publish', 'cook.abandon', 'cook.draft_saved', 'cook.draft_published', 'cook.edited', 'cook.starred', 'cook.deleted', 'cook.restored', 'version.branched', 'link.pasted', 'share_in.received', 'wish.add', 'wish.cooked', 'wish.marked_done', 'wish.deleted', 'wish_collection.created', 'wish_collection.deleted', 'wish_collection.items_changed', 'friend.added', 'friend.muted', 'friend.removed', 'friend.blocked', 'friend.suggestion_dismissed', 'welcome.hidden', 'invite.created', 'invite.shared', 'invite_card.shown', 'invite_card.closed', 'prompt_card.shown', 'prompt_card.closed', 'social.reaction', 'social.comment', 'social.comment_deleted', 'social.reactors_opened', 'social.comment_reaction', 'notification.opened', 'push.ask', 'push.permission', 'push.toggled', 'push.open', 'feed.end_reached', 'feed.new_loaded', 'feed_recap.shown', 'feed_recap.opened', 'seasonal.shown', 'seasonal.opened', 'seasonal.past_opened', 'seasonal.item_opened', 'seasonal.link_opened', 'public_share.enabled', 'public_share.shared', 'public_share.stopped', 'join_request.handled', 'onboarding.step', 'footprint.shared', 'cook_card.shared', 'feedback.sent', 'settings.changed', 'error']
$$;

---------------------------------------------------------------------------
-- 8. 排程：每月 25 日台灣 08:30（寫草稿之前）。25 日之後才部署的話，現在就排下個月的
---------------------------------------------------------------------------
select cron.schedule('seasonal-links', '30 0 25 * *', 'select private.enqueue_seasonal_links()');
select private.enqueue_seasonal_links() where extract(day from now() at time zone 'Asia/Taipei') >= 25;
