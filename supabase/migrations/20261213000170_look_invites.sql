-- 2-49 發佈時私下請朋友來看（02 K〈請朋友來看〉、05 CookLookInvite、16）
-- 1. cook_look_invites（草稿時存清單，發佈時通知並記 notified_at）與 RLS
-- 2. friend_preferences.mute_look_invites、set_friend_look_muted；my_friends、person_page 多回 look_muted
-- 3. 通知類型 look_invite 與它的開關
-- 4. save_cook 多 p_look_invites（放最後面、有預設值，舊版 App 照常呼叫）；publish_cook 發佈時通知
-- 5. look_invite_suggestions：面板裡跟這道菜有關的朋友
-- 6. feed_page 的紀錄多 invited_me，「跟我有關的先」把請我來看的往前排
-- 只加資料表、欄位、函式、放寬參數；不動現有資料。

---------------------------------------------------------------------------
-- 1. 資料表
---------------------------------------------------------------------------

create table public.cook_look_invites (
  cook_id uuid not null references public.cooks (id) on delete cascade,
  invitee_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  -- 發佈時有送出通知才有值
  notified_at timestamptz,
  primary key (cook_id, invitee_id)
);
create index cook_look_invites_invitee on public.cook_look_invites (invitee_id);

alter table public.cook_look_invites enable row level security;
revoke all on public.cook_look_invites from anon, authenticated, service_role;
grant select on public.cook_look_invites to authenticated;

create policy "作者讀自己紀錄的邀請" on public.cook_look_invites for select to authenticated
  using (exists (select 1 from public.cooks c where c.id = cook_id and c.user_id = (select auth.uid())));

create policy "被請的人讀送出的邀請" on public.cook_look_invites for select to authenticated
  using (invitee_id = (select auth.uid()) and notified_at is not null);

---------------------------------------------------------------------------
-- 2. 好友設定
---------------------------------------------------------------------------

alter table public.friend_preferences add column mute_look_invites boolean not null default false;

create function public.set_friend_look_muted(p_friend_id uuid, p_muted boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
begin
  if p_muted is null then
    raise exception 'invalid_argument' using errcode = '22023';
  end if;
  if not private.is_friend(v_user, p_friend_id) then
    raise exception 'not_friends' using errcode = 'P0002';
  end if;
  insert into public.friend_preferences (user_id, friend_id, mute_look_invites)
    values (v_user, p_friend_id, p_muted)
    on conflict (user_id, friend_id) do update set mute_look_invites = excluded.mute_look_invites;
end;
$$;
revoke execute on function public.set_friend_look_muted(uuid, boolean) from public, anon, service_role;
grant execute on function public.set_friend_look_muted(uuid, boolean) to authenticated;

-- 回傳多一欄：要先刪掉再建（舊版 App 照欄位名稱讀，多的欄位不影響）
drop function public.my_friends();
create function public.my_friends()
returns table (friend_id uuid, display_name text, muted boolean, latest_cook_title text, look_muted boolean)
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
    fr.friend_id,
    i.display_name,
    coalesce(p.mute_feed, false),
    lc.title,
    coalesce(p.mute_look_invites, false)
  from (
    select case when f.user_low_id = v_user then f.user_high_id else f.user_low_id end as friend_id,
           f.accepted_at
    from public.friendships f
    where f.status = 'accepted' and v_user in (f.user_low_id, f.user_high_id)
  ) fr
  join public.user_identities i on i.user_id = fr.friend_id
  left join public.friend_preferences p on p.user_id = v_user and p.friend_id = fr.friend_id
  left join lateral (
    select c.title
    from public.cooks c
    where c.user_id = fr.friend_id and private.can_view_cook(v_user, c.id)
    order by c.published_at desc, c.id desc
    limit 1
  ) lc on true
  order by fr.accepted_at desc, fr.friend_id;
end;
$$;
revoke execute on function public.my_friends() from public, anon, service_role;
grant execute on function public.my_friends() to authenticated;

drop function public.person_page(uuid);
create function public.person_page(p_user_id uuid)
returns table (display_name text, bio text, muted boolean, look_muted boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
begin
  if not private.can_open_person(v_user, p_user_id) then
    return;
  end if;
  return query
  select i.display_name, i.bio, coalesce((
    select fp.mute_feed from public.friend_preferences fp where fp.user_id = v_user and fp.friend_id = p_user_id
  ), false), coalesce((
    select fp.mute_look_invites from public.friend_preferences fp where fp.user_id = v_user and fp.friend_id = p_user_id
  ), false)
  from public.user_identities i
  where i.user_id = p_user_id;
end;
$$;
revoke execute on function public.person_page(uuid) from public, anon, service_role;
grant execute on function public.person_page(uuid) to authenticated;

---------------------------------------------------------------------------
-- 3. 通知類型
---------------------------------------------------------------------------

alter table public.notifications drop constraint notifications_type_check;
alter table public.notifications
  add constraint notifications_type_check check (type in (
    'wish_your_cook', 'continued_your_cook', 'comment', 'comment_reply', 'reaction', 'comment_reaction',
    'invitee_joined', 'friend_request', 'try_later_your_cook', 'adopted_your_cook', 'look_invite'
  ));

alter table public.user_settings drop constraint user_settings_notify_check;
alter table public.user_settings
  add constraint user_settings_notify_check check (extensions.jsonb_matches_schema(
    '{
      "type": "object",
      "required": ["schemaVersion"],
      "additionalProperties": false,
      "properties": {
        "schemaVersion": { "const": 1 },
        "wish_your_cook": { "type": "boolean" },
        "continued_your_cook": { "type": "boolean" },
        "comment": { "type": "boolean" },
        "comment_reply": { "type": "boolean" },
        "reaction": { "type": "boolean" },
        "comment_reaction": { "type": "boolean" },
        "invitee_joined": { "type": "boolean" },
        "friend_request": { "type": "boolean" },
        "try_later_your_cook": { "type": "boolean" },
        "adopted_your_cook": { "type": "boolean" },
        "look_invite": { "type": "boolean" }
      }
    }',
    notify
  ));

---------------------------------------------------------------------------
-- 4. 存草稿、發佈
---------------------------------------------------------------------------

-- 發佈時通知勾到的朋友：還是好友、沒有封鎖、看得到這筆、沒有不收作者的邀請的才送；
-- 關掉 look_invite 這一類、或封鎖的，由通知的共同規則擋下（那時不記 notified_at）。
-- 都不告訴請的人
create function private.send_look_invites(p_cook_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  v_id uuid;
begin
  for r in
    select i.invitee_id, c.user_id as author_id
    from public.cook_look_invites i
    join public.cooks c on c.id = i.cook_id
    where i.cook_id = p_cook_id and c.visibility = 'friends'
      and private.is_friend(c.user_id, i.invitee_id)
      and not private.is_blocked(c.user_id, i.invitee_id)
      and private.can_view_cook(i.invitee_id, c.id)
      and not exists (
        select 1 from public.friend_preferences fp
        where fp.user_id = i.invitee_id and fp.friend_id = c.user_id and fp.mute_look_invites
      )
  loop
    insert into public.notifications (user_id, type, actor_ids, post_id)
      values (r.invitee_id, 'look_invite', array[r.author_id], p_cook_id)
      returning id into v_id;
    if v_id is not null then
      update public.cook_look_invites i set notified_at = now()
        where i.cook_id = p_cook_id and i.invitee_id = r.invitee_id;
    end if;
  end loop;
end;
$$;
revoke execute on function private.send_look_invites(uuid) from public, anon, authenticated, service_role;

-- 多一個參數就是另一個函式：先拿掉舊的，免得兩個版本都帶預設值時呼叫變得模糊。
-- 新的參數放最後面、有預設值，舊版 App 用原本的具名參數呼叫照樣解析到這一個
drop function public.save_cook(uuid, timestamptz, jsonb, jsonb, jsonb, jsonb);
create function public.save_cook(p_id uuid, p_expected_updated_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_fields jsonb DEFAULT '{}'::jsonb, p_version jsonb DEFAULT NULL::jsonb, p_photos jsonb DEFAULT NULL::jsonb, p_sources jsonb DEFAULT NULL::jsonb, p_look_invites uuid[] DEFAULT NULL::uuid[])
 RETURNS cooks
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_user uuid := private.require_active_user();
  v_cook public.cooks;
  v_found boolean;
  v_version_id uuid;
  v_title text;
  v_default_on date;
  v_default_visibility text;
  v_wish uuid;
  v_not_same text;
begin
  p_fields := coalesce(nullif(p_fields, 'null'::jsonb), '{}');
  p_version := nullif(p_version, 'null'::jsonb);
  p_photos := nullif(p_photos, 'null'::jsonb);
  p_sources := nullif(p_sources, 'null'::jsonb);

  perform private.assert_json_matches('fields', '{
    "type": "object", "additionalProperties": false,
    "properties": {
      "title": { "type": ["string", "null"] },
      "subtitle": { "type": ["string", "null"] },
      "body": { "type": ["string", "null"] },
      "cooked_on": { "type": "string", "pattern": "^[0-9]{4}-[0-9]{2}-[0-9]{2}$" },
      "visibility": { "enum": ["friends", "private"] },
      "distance": { "enum": ["same", "tweak", "major", "remix", null] },
      "wish_id": { "type": ["string", "null"] },
      "not_same_dish_key": { "type": ["string", "null"] }
    }
  }', p_fields);
  if p_version is not null then
    perform private.assert_json_matches('version', '{
      "type": "object", "required": ["id"], "additionalProperties": false,
      "properties": {
        "id": { "type": "string" }, "new": { "type": "boolean" },
        "label": { "type": ["string", "null"] }, "branched_from": { "type": ["string", "null"] }
      }
    }', p_version);
  end if;
  if p_photos is not null then
    perform private.assert_json_matches('photos', '{
      "type": "array", "maxItems": 50,
      "items": {
        "type": "object", "required": ["id", "width", "height"], "additionalProperties": false,
        "properties": {
          "id": { "type": "string" },
          "width": { "type": "integer", "minimum": 1, "maximum": 4000 },
          "height": { "type": "integer", "minimum": 1, "maximum": 4000 },
          "caption": { "type": ["string", "null"] },
          "taken_at": { "type": ["string", "null"] }
        }
      }
    }', p_photos);
  end if;
  if p_sources is not null then
    perform private.assert_json_matches('sources', '{
      "type": "array", "maxItems": 20,
      "items": {
        "type": "object", "required": ["kind"], "additionalProperties": false,
        "properties": {
          "kind": { "type": "string" }, "ancestor_id": { "type": "string" },
          "source_cook_id": { "type": "string" }, "try_later_id": { "type": ["string", "null"] }
        }
      }
    }', p_sources);
  end if;

  -- 從哪一筆想做開始的：帶 null 是清掉，沒帶是不動
  v_wish := nullif(p_fields ->> 'wish_id', '')::uuid;

  -- 草稿上回答「不是這道菜」的那道菜：空字串存成 null，帶 null 是清掉，沒帶是不動；最多 64 字
  v_not_same := nullif(btrim(p_fields ->> 'not_same_dish_key'), '');
  if v_not_same is not null and char_length(v_not_same) > 64 then
    raise exception 'invalid_argument: not_same_dish_key' using errcode = '22023';
  end if;

  select * into v_cook from public.cooks c where c.id = p_id for update;
  v_found := found;

  if v_found then
    -- 別人的紀錄與不存在一樣回覆，不洩漏它存在
    if v_cook.user_id is distinct from v_user then
      raise exception 'cook_not_found' using errcode = 'P0002';
    end if;
    if v_cook.status <> 'draft' then
      raise exception 'cook_not_draft' using errcode = '23514', hint = '發佈後的修改請用 update_cook';
    end if;
    if p_expected_updated_at is null then
      if v_cook.updated_at <> v_cook.created_at then
        raise exception 'cook_conflict' using errcode = 'P0001';
      end if;
    elsif v_cook.updated_at <> p_expected_updated_at then
      raise exception 'cook_conflict' using errcode = 'P0001';
    end if;
  elsif p_expected_updated_at is not null then
    raise exception 'cook_not_found' using errcode = 'P0002';
  end if;

  -- 只能指向自己、沒刪除的想做；別人的與不存在一樣回覆
  if v_wish is not null and not exists (
    select 1 from public.wishes w where w.id = v_wish and w.user_id = v_user and w.deleted_at is null
  ) then
    raise exception 'wish_not_found' using errcode = 'P0002';
  end if;

  if p_version is not null then
    v_version_id := private.resolve_cook_version(v_user, p_version);
  else
    v_version_id := v_cook.version_id;
  end if;

  v_title := case when p_fields ? 'title'
    then btrim(regexp_replace(coalesce(p_fields ->> 'title', ''), '\s*[\r\n]+\s*', ' ', 'g'))
    else v_cook.title end;

  if not v_found then
    -- 沒帶的欄位用預設：日期是使用者時區的今天、誰看得到讀設定
    select (now() at time zone s.timezone)::date, s.default_visibility into v_default_on, v_default_visibility
      from public.user_settings s where s.user_id = v_user;
    insert into public.cooks (id, user_id, version_id, title, subtitle, body, cooked_on, visibility, distance, wish_id, not_same_dish_key)
      values (
        p_id, v_user, v_version_id, coalesce(v_title, ''),
        private.clean_subtitle(p_fields ->> 'subtitle'),
        nullif(btrim(p_fields ->> 'body'), ''),
        coalesce((p_fields ->> 'cooked_on')::date, v_default_on, (now() at time zone 'Asia/Taipei')::date),
        coalesce(p_fields ->> 'visibility', v_default_visibility, 'friends'),
        p_fields ->> 'distance',
        v_wish,
        v_not_same
      );
  else
    update public.cooks c set
      version_id = v_version_id,
      title = v_title,
      subtitle = case when p_fields ? 'subtitle' then private.clean_subtitle(p_fields ->> 'subtitle') else c.subtitle end,
      body = case when p_fields ? 'body' then nullif(btrim(p_fields ->> 'body'), '') else c.body end,
      cooked_on = coalesce((p_fields ->> 'cooked_on')::date, c.cooked_on),
      visibility = coalesce(p_fields ->> 'visibility', c.visibility),
      distance = case when p_fields ? 'distance' then p_fields ->> 'distance' else c.distance end,
      wish_id = case when p_fields ? 'wish_id' then v_wish else c.wish_id end,
      not_same_dish_key = case when p_fields ? 'not_same_dish_key' then v_not_same else c.not_same_dish_key end
    where c.id = p_id;
  end if;

  if p_photos is not null then
    perform private.apply_cook_photos(v_user, p_id, p_photos);
  end if;
  if p_sources is not null then
    perform private.apply_cook_sources(p_id, p_sources);
  end if;
  -- 「用了」：來源或日期有動時，整份再檢查一次（不晚於這一筆、最多 5 個）
  if p_sources is not null or p_fields ? 'cooked_on' then
    perform private.check_cook_uses(p_id);
  end if;

  -- 請朋友來看（02 K）：完整清單，null 是不動。只能是好友；只有自己看的一律清空
  if (select c.visibility from public.cooks c where c.id = p_id) = 'private' then
    delete from public.cook_look_invites i where i.cook_id = p_id;
  elsif p_look_invites is not null then
    if exists (select 1 from unnest(p_look_invites) u where u is null or not private.is_friend(v_user, u)) then
      raise exception 'invalid_argument: look_invites' using errcode = '22023';
    end if;
    delete from public.cook_look_invites i where i.cook_id = p_id and i.invitee_id <> all (p_look_invites);
    insert into public.cook_look_invites (cook_id, invitee_id)
      select p_id, u from unnest(p_look_invites) u
      on conflict (cook_id, invitee_id) do nothing;
  end if;

  -- 草稿換了版本：原本空的新版本一起刪
  if v_found and v_cook.version_id is not null and v_cook.version_id is distinct from v_version_id then
    perform private.drop_version_if_empty(v_cook.version_id);
  end if;

  select * into v_cook from public.cooks c where c.id = p_id;
  return v_cook;
end;
$function$;
revoke execute on function public.save_cook(uuid, timestamptz, jsonb, jsonb, jsonb, jsonb, uuid[]) from public, anon, service_role;
grant execute on function public.save_cook(uuid, timestamptz, jsonb, jsonb, jsonb, jsonb, uuid[]) to authenticated;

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
      -- 菜名和字典完全相同；對不到再看結尾（背景整理可以改得更準）
      v_dish := private.match_dish(v_cook.title);
      v_matched_by := case when v_dish is not null then 'dictionary' end;
      if v_dish is null then
        v_dish := private.match_dish_suffix(v_cook.title);
        v_matched_by := case when v_dish is not null then 'suffix' end;
      end if;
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

  -- 請朋友來看：發佈時才通知（要在 status 改成已發佈、posts 建好之後）
  perform private.send_look_invites(p_id);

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
-- 5. 面板裡跟這道菜有關的朋友
---------------------------------------------------------------------------

-- p_wish_id：草稿掛的想做（自己的）。source：那則想做是從朋友分享的想做收進來的，那位朋友；
-- also：同一則想做也想做的朋友。都只回好友；同一人只回一次，source 優先
create function public.look_invite_suggestions(p_wish_id uuid)
returns table (friend_id uuid, reason text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
begin
  if not exists (select 1 from public.wishes w where w.id = p_wish_id and w.user_id = v_user and w.deleted_at is null) then
    return;
  end if;
  return query
  with source as (
    select sw.user_id as id
    from public.wishes w
    join public.wishes sw on sw.id = w.source_wish_id
    where w.id = p_wish_id and sw.deleted_at is null and sw.shared_to_feed
      and private.is_friend(v_user, sw.user_id) and private.can_view_post(v_user, sw.id)
  ),
  also as (
    select distinct r.user_id as id
    from private.wish_companion_rows(v_user, array[p_wish_id]) r
    where r.kind = 'also' and r.user_id is not null and private.is_friend(v_user, r.user_id)
  )
  select s.id, 'source'::text from source s
  union all
  select a.id, 'also'::text from also a where not exists (select 1 from source s where s.id = a.id);
end;
$$;
revoke execute on function public.look_invite_suggestions(uuid) from public, anon, service_role;
grant execute on function public.look_invite_suggestions(uuid) to authenticated;

---------------------------------------------------------------------------
-- 6. 動態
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
