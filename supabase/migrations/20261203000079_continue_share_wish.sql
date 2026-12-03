-- 2-05 接著做與分享想做
-- 1. 想做：動態的話（share_text，和只有本人看得到的備註分開）、add_wish 多 p_shared、p_share_text、set_wish_shared；
--    想做這張表改回只有本人能讀（朋友經 feed_page 拿分享出去的想做，不含備註）
-- 2. 接著做：cook_sources 多 continue、adopt；發紀錄時第一筆的 continue 決定版本的 continued_from_cook_id 與場地，
--    接在已經有紀錄的版本後面時記成 adopt
-- 3. 用了：可以挑作者看得到的朋友的紀錄
-- 4. feed_page 的想做多動態的話與做出來的紀錄

---------------------------------------------------------------------------
-- 1. 想做
---------------------------------------------------------------------------

alter table public.app_config drop constraint app_config_text_limits_check;
update public.app_config set text_limits = text_limits || '{"wish_share_text": 500}';
alter table public.app_config
  alter column text_limits set default
    '{"title": 40, "subtitle": 20, "body": 3000, "wish_note": 500, "wish_share_text": 500, "comment": 500, "bio": 100, "version_label": 20, "photo_caption": 20}';
alter table public.app_config
  add constraint app_config_text_limits_check check (extensions.jsonb_matches_schema(
    '{
      "type": "object",
      "required": ["title", "subtitle", "body", "wish_note", "wish_share_text", "comment", "bio", "version_label", "photo_caption"],
      "additionalProperties": { "type": "integer", "minimum": 1 }
    }',
    text_limits
  ));

-- 動態的話：分享成動態時給朋友看的一段話；取消分享後保留，再分享時沿用
alter table public.wishes add column share_text text check (btrim(share_text) <> '');

create or replace function private.wishes_before_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.assert_text_limit('title', new.title);
  perform private.assert_text_limit('wish_note', new.note);
  perform private.assert_text_limit('wish_share_text', new.share_text);
  return new;
end;
$$;

-- 想做這張表只有本人讀得到（備註是私人的）；朋友看到的分享出去的想做由 feed_page 回傳，不含備註
drop policy "看得到動態的人讀分享的想做" on public.wishes;

-- 收進想做：多 p_shared（同時分享到動態）與 p_share_text（動態的話）。分享的想做由觸發器建立動態
drop function public.add_wish(uuid, text, text, uuid, text, uuid);
create function public.add_wish(
  p_id uuid,
  p_title text,
  p_note text default null,
  p_ancestor_id uuid default null,
  p_dish_id text default null,
  p_source_cook_id uuid default null,
  p_shared boolean default false,
  p_share_text text default null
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

  insert into public.wishes (id, user_id, title, note, dish_id, source_cook_id, ancestor_id, shared_to_feed, share_text)
    values (p_id, v_user, v_title, nullif(btrim(p_note), ''), v_dish, p_source_cook_id, p_ancestor_id,
            coalesce(p_shared, false), nullif(btrim(p_share_text), ''))
    returning * into v_wish;
  return v_wish;
end;
$$;

-- 之後才分享、取消分享、改動態的話。p_share_text 沒給（null）就沿用原本的，給空字串是清掉；取消分享時動態的話保留
create function public.set_wish_shared(
  p_id uuid,
  p_shared boolean,
  p_share_text text default null
)
returns public.wishes
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
  v_wish public.wishes;
begin
  select * into v_wish from public.wishes w
    where w.id = p_id and w.user_id = v_user and w.deleted_at is null for update;
  if not found then
    raise exception 'wish_not_found' using errcode = 'P0002';
  end if;
  update public.wishes w set
    shared_to_feed = coalesce(p_shared, w.shared_to_feed),
    share_text = case when p_share_text is null then w.share_text else nullif(btrim(p_share_text), '') end
  where w.id = p_id
  returning * into v_wish;
  return v_wish;
end;
$$;

revoke execute on function
  public.add_wish(uuid, text, text, uuid, text, uuid, boolean, text),
  public.set_wish_shared(uuid, boolean, text)
  from public, anon, service_role;
grant execute on function
  public.add_wish(uuid, text, text, uuid, text, uuid, boolean, text),
  public.set_wish_shared(uuid, boolean, text)
  to authenticated;

---------------------------------------------------------------------------
-- 2. 接著做：cook_sources 的 continue、adopt
---------------------------------------------------------------------------

alter table public.cook_sources drop constraint cook_sources_kind_check;
alter table public.cook_sources drop constraint cook_sources_shape;
alter table public.cook_sources
  add constraint cook_sources_kind_check check (kind in ('ancestor', 'uses', 'continue', 'adopt')),
  add constraint cook_sources_shape check (
    (kind = 'ancestor' and ancestor_id is not null and source_cook_id is null)
    or (kind = 'uses' and ancestor_id is null)
    or (kind in ('continue', 'adopt') and ancestor_id is null and source_cook_id is not null)
  );

-- 同一個來源重複的限制只管「用了」（接著做的來源也可以同時是用了的來源）
drop index public.cook_sources_uses_unique;
create unique index cook_sources_uses_unique on public.cook_sources (cook_id, source_cook_id) where kind = 'uses';
-- 一筆紀錄最多一個接著做
create unique index cook_sources_continue_unique on public.cook_sources (cook_id) where kind = 'continue';

-- 有人接著做、收下的紀錄不能真正刪除，只能變墓碑
create or replace function private.cook_is_referenced(p_cook_id uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (select 1 from public.wishes w where w.source_cook_id = p_cook_id)
      or exists (select 1 from public.versions v where v.continued_from_cook_id = p_cook_id)
      or exists (
        select 1 from public.cook_sources s
        where s.source_cook_id = p_cook_id and s.kind in ('continue', 'adopt')
      );
$$;

-- 參考了的清單（完整清單）。收 ancestor、uses、continue（朋友的紀錄，只有草稿能改；adopt 由發佈時產生，不接受送進來）。
-- uses、continue 的來源：沒有在這一筆原本的清單裡的，要是作者看得到、已發佈、沒刪除的紀錄；
-- uses 可以是自己的，continue 不能是自己的。原本就有的照舊（來源之後被刪掉或朋友關係變了也留著）。
-- 已發佈的紀錄：continue、adopt 不能改（送進來的 continue 略過，也不會被拿掉）。
create or replace function private.apply_cook_sources(p_cook_id uuid, p_sources jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid;
  v_status text;
  v_ids uuid[];
  v_uses uuid[];
  v_cont uuid[];
  v_new uuid;
begin
  if exists (select 1 from jsonb_array_elements(p_sources) x where x ->> 'kind' not in ('ancestor', 'uses', 'continue')) then
    raise exception 'source_kind_not_supported' using errcode = '22023';
  end if;
  select c.user_id, c.status into v_user, v_status from public.cooks c where c.id = p_cook_id;

  select coalesce(array_agg(distinct (x ->> 'ancestor_id')::uuid), '{}') into v_ids
    from jsonb_array_elements(p_sources) x where x ->> 'kind' = 'ancestor';
  if (select count(*) from public.ancestors a where a.id = any (v_ids)) <> cardinality(v_ids) then
    raise exception 'ancestor_not_found' using errcode = 'P0002';
  end if;

  select coalesce(array_agg((x ->> 'source_cook_id')::uuid), '{}') into v_uses
    from jsonb_array_elements(p_sources) x where x ->> 'kind' = 'uses';
  if exists (select 1 from jsonb_array_elements(p_sources) x where x ->> 'kind' in ('uses', 'continue') and x ->> 'source_cook_id' is null) then
    raise exception 'source_invalid' using errcode = '23514', detail = 'not_found';
  end if;
  if cardinality(v_uses) <> (select count(distinct u) from unnest(v_uses) u) then
    raise exception 'source_invalid' using errcode = '23514', detail = 'duplicate';
  end if;
  if cardinality(v_uses) > 5 then
    raise exception 'source_invalid' using errcode = '23514', detail = 'too_many';
  end if;
  if p_cook_id = any (v_uses) then
    raise exception 'source_invalid' using errcode = '23514', detail = 'self';
  end if;
  for v_new in
    select u from unnest(v_uses) u
    where not exists (select 1 from public.cook_sources s where s.cook_id = p_cook_id and s.kind = 'uses' and s.source_cook_id = u)
  loop
    -- 自己已發佈的紀錄，或作者現在看得到的朋友的紀錄
    if not exists (
      select 1 from public.cooks u
      where u.id = v_new and u.status = 'published'
        and u.deleted_at is null and u.purged_at is null
        and (u.user_id = v_user or private.can_view_cook(v_user, u.id))
    ) then
      raise exception 'source_invalid' using errcode = '23514', detail = 'not_found';
    end if;
  end loop;

  -- 接著做：只有草稿能改；最多一個，不能是自己的
  if v_status = 'draft' then
    select coalesce(array_agg((x ->> 'source_cook_id')::uuid), '{}') into v_cont
      from jsonb_array_elements(p_sources) x where x ->> 'kind' = 'continue';
    if cardinality(v_cont) > 1 then
      raise exception 'source_invalid' using errcode = '23514', detail = 'too_many';
    end if;
    for v_new in
      select u from unnest(v_cont) u
      where not exists (select 1 from public.cook_sources s where s.cook_id = p_cook_id and s.kind = 'continue' and s.source_cook_id = u)
    loop
      if exists (select 1 from public.cooks u where u.id = v_new and u.user_id = v_user) then
        raise exception 'source_invalid' using errcode = '23514', detail = 'self';
      end if;
      if not exists (
        select 1 from public.cooks u
        where u.id = v_new and u.status = 'published'
          and u.deleted_at is null and u.purged_at is null
          and private.can_view_cook(v_user, u.id)
      ) then
        raise exception 'source_invalid' using errcode = '23514', detail = 'not_found';
      end if;
    end loop;
    delete from public.cook_sources s
      where s.cook_id = p_cook_id and s.kind = 'continue' and (s.source_cook_id is null or s.source_cook_id <> all (v_cont));
    insert into public.cook_sources (cook_id, kind, source_cook_id)
      select p_cook_id, 'continue', u from unnest(v_cont) u
      where not exists (select 1 from public.cook_sources s where s.cook_id = p_cook_id and s.kind = 'continue');
  end if;

  delete from public.cook_sources s
    where s.cook_id = p_cook_id and (
      (s.kind = 'ancestor' and s.ancestor_id <> all (v_ids))
      or (s.kind = 'uses' and (s.source_cook_id is null or s.source_cook_id <> all (v_uses))));
  insert into public.cook_sources (cook_id, kind, ancestor_id)
    select p_cook_id, 'ancestor', a from unnest(v_ids) a
    on conflict (cook_id, ancestor_id) do nothing;
  insert into public.cook_sources (cook_id, kind, source_cook_id)
    select p_cook_id, 'uses', u from unnest(v_uses) u
    on conflict (cook_id, source_cook_id) where kind = 'uses' do nothing;
end;
$$;

-- 一筆紀錄的「用了」整份檢查：最多 5 個；不是自己本身、做的日期不晚於這一筆、不繞成環。
-- 來源可以是朋友的（加進來的當下已檢查看不看得到，發佈時看不到的會先拿掉）；已刪除或墓碑的略過
create or replace function private.check_cook_uses(p_cook_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cook public.cooks;
begin
  select * into v_cook from public.cooks c where c.id = p_cook_id;
  if (select count(*) from public.cook_sources s where s.cook_id = p_cook_id and s.kind = 'uses') > 5 then
    raise exception 'source_invalid' using errcode = '23514', detail = 'too_many';
  end if;
  if exists (
    select 1 from public.cook_sources s join public.cooks u on u.id = s.source_cook_id
    where s.cook_id = p_cook_id and s.kind = 'uses'
      and u.deleted_at is null and u.purged_at is null
      and u.id = v_cook.id
  ) then
    raise exception 'source_invalid' using errcode = '23514', detail = 'not_found';
  end if;
  if exists (
    select 1 from public.cook_sources s join public.cooks u on u.id = s.source_cook_id
    where s.cook_id = p_cook_id and s.kind = 'uses'
      and u.deleted_at is null and u.purged_at is null
      and u.cooked_on > v_cook.cooked_on
  ) then
    raise exception 'source_invalid' using errcode = '23514', detail = 'too_late';
  end if;
  -- 不能繞成環：從這一筆用了的來源一層一層往下找（最多 10 層），找回這一筆就擋（同一天做的兩筆互相用也算）
  if exists (
    with recursive chain (cook_id, depth) as (
      select s.source_cook_id, 1 from public.cook_sources s
        where s.cook_id = p_cook_id and s.kind = 'uses' and s.source_cook_id is not null
      union all
      select s.source_cook_id, c.depth + 1 from chain c
        join public.cook_sources s on s.cook_id = c.cook_id and s.kind = 'uses' and s.source_cook_id is not null
        where c.depth < 10
    )
    select 1 from chain where cook_id = p_cook_id
  ) then
    raise exception 'source_invalid' using errcode = '23514', detail = 'cycle';
  end if;
end;
$$;

-- 發佈：多處理接著做（版本的第一筆決定 continued_from_cook_id 與場地；接在已經有紀錄的版本後面記成 adopt）
create or replace function public.publish_cook(
  p_id uuid,
  p_expected_updated_at timestamptz default null
)
returns public.cooks
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
  v_cook public.cooks;
  v_version public.versions;
  v_missing text[] := '{}';
  v_photos integer;
  v_max integer;
  v_first boolean;
  v_dish text;
  v_matched_by text;
  v_base public.versions;
  v_cont public.cook_sources;
  v_venue uuid;
begin
  select * into v_cook from public.cooks c where c.id = p_id and c.user_id = v_user for update;
  if not found then
    raise exception 'cook_not_found' using errcode = 'P0002';
  end if;
  if v_cook.status = 'published' then
    return v_cook;
  end if;
  if p_expected_updated_at is not null and v_cook.updated_at <> p_expected_updated_at then
    raise exception 'cook_conflict' using errcode = 'P0001';
  end if;

  select count(*) into v_photos from public.photos p where p.owner_type = 'cook' and p.owner_id = p_id;
  select c.max_photos_per_cook into v_max from public.app_config c;
  if btrim(v_cook.title) = '' then v_missing := array_append(v_missing, 'title'); end if;
  if v_cook.version_id is null then v_missing := array_append(v_missing, 'version'); end if;
  if v_photos < 1 or v_photos > v_max then v_missing := array_append(v_missing, 'photos'); end if;
  if cardinality(v_missing) > 0 then
    raise exception 'cook_incomplete' using errcode = '23514', detail = array_to_string(v_missing, ',');
  end if;

  select * into v_version from public.versions v where v.id = v_cook.version_id for update;
  v_first := not exists (
    select 1 from public.cooks c where c.version_id = v_cook.version_id and c.status = 'published' and c.id <> p_id
  );

  -- 接著做：草稿放著的時候朋友的紀錄被刪掉、或變得看不到的拿掉（不擋發佈）
  select * into v_cont from public.cook_sources s where s.cook_id = p_id and s.kind = 'continue';
  if found and not exists (
    select 1 from public.cooks u
    where u.id = v_cont.source_cook_id and u.status = 'published' and u.deleted_at is null and u.purged_at is null
      and u.user_id is not null and u.user_id <> v_user and private.can_view_cook(v_user, u.id)
  ) then
    delete from public.cook_sources s where s.id = v_cont.id;
    v_cont := null;
  end if;
  if v_cont.id is not null then
    if v_first then
      select u.user_id into v_venue from public.cooks u where u.id = v_cont.source_cook_id;
    else
      -- 這個版本已經有紀錄：接著做只有版本的第一筆有，朋友的那筆記成收下
      update public.cook_sources s set kind = 'adopt' where s.id = v_cont.id;
    end if;
  end if;

  if v_first then
    if v_version.dish_id is not null then
      v_dish := v_version.dish_id;
      v_matched_by := v_version.dish_matched_by;
    elsif v_version.branched_from_version_id is not null then
      select * into v_base from public.versions b where b.id = v_version.branched_from_version_id;
      v_dish := v_base.dish_id;
      v_matched_by := v_base.dish_matched_by;
    else
      v_dish := private.match_dish(v_cook.title);
      v_matched_by := case when v_dish is not null then 'dictionary' end;
    end if;
    -- 場地：接著做的那筆紀錄的作者；沒有接著做就是自己
    update public.versions v set
      dish_id = v_dish,
      dish_matched_by = v_matched_by,
      continued_from_cook_id = case when v_cont.id is not null then v_cont.source_cook_id else v.continued_from_cook_id end,
      venue_user_id = case when v_cont.id is not null then v_venue else coalesce(v.venue_user_id, v_user) end
    where v.id = v_version.id;
  end if;

  -- 「用了」：草稿放著的時候來源被刪掉、或變得看不到的拿掉，剩下的整份再檢查一次
  delete from public.cook_sources s
    where s.cook_id = p_id and s.kind = 'uses'
      and not exists (
        select 1 from public.cooks u
        where u.id = s.source_cook_id and u.status = 'published' and u.deleted_at is null and u.purged_at is null
          and (u.user_id = v_user or private.can_view_cook(v_user, u.id)));
  perform private.check_cook_uses(p_id);

  update public.cooks c set status = 'published', published_at = now() where c.id = p_id;

  if v_cook.wish_id is not null then
    update public.wishes w set cooked_cook_id = p_id
      where w.id = v_cook.wish_id and w.user_id = v_user and w.deleted_at is null;
  end if;

  perform private.enqueue_organize_cook(p_id, interval '0');

  select * into v_cook from public.cooks c where c.id = p_id;
  return v_cook;
end;
$$;

---------------------------------------------------------------------------
-- 3. feed_page：想做多動態的話與做出來的紀錄（看得到那筆紀錄才給）。不給備註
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
      (pg.published_at at time zone 'Asia/Taipei')::date as day,
      -- 同一個人同一天連發：第三筆起往下排
      (row_number() over (
        partition by pg.author_id, (pg.published_at at time zone 'Asia/Taipei')::date
        order by pg.published_at, pg.id
      )) > 2 as demoted,
      pg.author_id is distinct from v_user and (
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
        'cooked_title', case when private.can_view_cook(v_user, w.cooked_cook_id) then ck.title end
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
          ), 'none')
        end
      )
      from public.posts mp
      left join public.user_identities ii on ii.user_id = mp.venue_user_id
      where mp.id = r.id
    ) end
  from ranked r
  left join public.user_identities i on i.user_id = r.author_id
  order by r.day desc, r.demoted, r.related desc, r.published_at desc, r.id desc;
end;
$$;

---------------------------------------------------------------------------
-- 4. cook_uses：多回傳作者（朋友的紀錄顯示「誰做的」；來源已刪除時是空的）
---------------------------------------------------------------------------

drop function public.cook_uses(uuid);
create function public.cook_uses(p_cook_id uuid)
returns table (
  direction text,
  source_id uuid,
  cook_id uuid,
  title text,
  subtitle text,
  cooked_on date,
  thumb_path text,
  is_deleted boolean,
  author_id uuid
)
language sql
stable
security definer
set search_path = ''
as $$
  select r.direction, r.source_id, r.cook_id, r.title, r.subtitle, r.cooked_on, r.thumb_path, r.is_deleted, r.author_id from (
    select 'uses'::text as direction, s.id as source_id, u.id as cook_id,
           case when d.dead then null else u.title end as title,
           case when d.dead then null else u.subtitle end as subtitle,
           case when d.dead then null else u.cooked_on end as cooked_on,
           ph.thumb_path, d.dead as is_deleted,
           case when d.dead then null else u.user_id end as author_id,
           s.created_at as ord1, null::date as ord2, null::timestamptz as ord3, s.id as ord4
    from public.cook_sources s
    left join public.cooks u on u.id = s.source_cook_id
    cross join lateral (
      select (u.id is null or u.deleted_at is not null or u.purged_at is not null or u.status <> 'published') as dead
    ) d
    left join lateral (
      select p.thumb_path from public.photos p
      where p.owner_type = 'cook' and p.owner_id = u.id and not d.dead order by p.sort_order limit 1
    ) ph on true
    where s.cook_id = p_cook_id and s.kind = 'uses'
      and private.can_view_cook((select auth.uid()), p_cook_id)
      and (d.dead or private.can_view_cook((select auth.uid()), u.id))
    union all
    select * from (
      select 'used_in'::text, s.id, c.id, c.title, c.subtitle, c.cooked_on, ph.thumb_path, false, c.user_id,
             null::timestamptz, c.cooked_on, c.published_at, c.id
      from public.cook_sources s
      join public.cooks c on c.id = s.cook_id
      left join lateral (
        select p.thumb_path from public.photos p
        where p.owner_type = 'cook' and p.owner_id = c.id order by p.sort_order limit 1
      ) ph on true
      where s.source_cook_id = p_cook_id and s.kind = 'uses'
        and c.status = 'published' and c.deleted_at is null and c.purged_at is null
        and private.can_view_cook((select auth.uid()), p_cook_id)
        and private.can_view_cook((select auth.uid()), c.id)
      order by c.cooked_on desc, c.published_at desc, c.id desc
      limit 100
    ) used_in
  ) r
  order by (r.direction = 'used_in'), r.ord1, r.ord2 desc, r.ord3 desc, r.ord4;
$$;

revoke execute on function public.cook_uses(uuid) from public, anon, service_role;
grant execute on function public.cook_uses(uuid) to authenticated;
