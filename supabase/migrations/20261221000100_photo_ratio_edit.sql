-- 2-108 照片比例與編輯的資料（02 H〈照片的比例〉〈編輯照片〉、04 ADR-06 第 6 點、05 Cook／Photo、16）
-- 1. cooks.photo_ratio（整篇照片共用的比例）、photos.edit（草稿還沒套用的編輯，pg_jsonschema 檢查）
-- 2. private.cook_photos_pending：還有沒套用的編輯、或照片比例不符
-- 3. save_cook 存得進 photo_ratio 與照片的 edit；apply_cook_photos 寫入 edit
-- 4. publish_cook 多選填的 p_photos（換照片與發佈在同一個交易），還有沒套用的照片就回 photo_edits_pending
-- 5. update_cook 多 photo_ratio，照片要符合比例，否則 photo_edits_pending
-- 只加欄位、函式、放寬參數；不動現有資料。沒選過比例的舊紀錄與舊版 App 開的草稿照常能存、能發佈。

---------------------------------------------------------------------------
-- 1. 欄位
---------------------------------------------------------------------------

alter table public.cooks
  add column photo_ratio text,
  add constraint cooks_photo_ratio_check check (photo_ratio is null or photo_ratio in ('tall', 'square', 'wide'));

-- edit 的格式；放在函式裡，資料表的檢查與函式的檢查用同一份
create function private.photo_edit_schema()
returns json
language sql
immutable
set search_path = ''
as $$
  select '{
    "type": "object",
    "required": ["schemaVersion", "filter", "strength"],
    "additionalProperties": false,
    "properties": {
      "schemaVersion": { "enum": [1] },
      "filter": { "enum": ["original", "auto", "bright", "fresh", "warm", "rich"] },
      "strength": { "type": "integer", "minimum": 0, "maximum": 100 },
      "crop": {
        "type": "object",
        "required": ["cx", "cy", "zoom"],
        "additionalProperties": false,
        "properties": {
          "cx": { "type": "number", "minimum": 0, "maximum": 1 },
          "cy": { "type": "number", "minimum": 0, "maximum": 1 },
          "zoom": { "type": "number", "minimum": 1, "maximum": 2 }
        }
      }
    }
  }'::json
$$;
-- photos_edit_check 用寫入者的權限呼叫它：service_role 對 photos 有寫入權，要能執行（同 is_uuid_v7）；
-- authenticated 對 photos 只有 SELECT，不用給
revoke execute on function private.photo_edit_schema() from public, anon, authenticated;
grant execute on function private.photo_edit_schema() to service_role;

alter table public.photos
  add column edit jsonb,
  add constraint photos_edit_check check (edit is null or extensions.jsonb_matches_schema(private.photo_edit_schema(), edit)),
  add constraint photos_edit_only_cook check (edit is null or owner_type = 'cook');

---------------------------------------------------------------------------
-- 2. 還沒套用的照片
---------------------------------------------------------------------------

-- 有照片的 edit 不是空的，或紀錄有 photo_ratio 而照片的寬高比不符（誤差 2% 以內，給取整數用）
create function private.cook_photos_pending(p_cook_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.photos p
    join public.cooks c on c.id = p.owner_id
    where p.owner_type = 'cook' and p.owner_id = p_cook_id
      and (
        p.edit is not null
        or (
          c.photo_ratio is not null
          and abs((p.width::numeric / p.height) / (case c.photo_ratio when 'tall' then 0.8 when 'square' then 1.0 else 4.0 / 3 end) - 1) > 0.02
        )
      )
  )
$$;
revoke execute on function private.cook_photos_pending(uuid) from public, anon, authenticated, service_role;
---------------------------------------------------------------------------
-- 3. apply_cook_photos、save_cook
---------------------------------------------------------------------------

create or replace function private.apply_cook_photos(p_user uuid, p_cook_id uuid, p_photos jsonb) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_item record;
  v_max integer;
  v_existing public.photos;
  v_base text;
begin
  select c.max_photos_per_cook into v_max from public.app_config c;
  if jsonb_array_length(p_photos) > v_max then
    raise exception 'photo_limit_reached' using errcode = '23514', detail = format('limit %s', v_max);
  end if;
  if (select count(distinct x ->> 'id') from jsonb_array_elements(p_photos) x) <> jsonb_array_length(p_photos) then
    raise exception 'invalid_argument: photos' using errcode = '22023', detail = 'duplicate id';
  end if;

  -- 先刪再建，張數上限的觸發器才不會被舊的佔住
  delete from public.photos p
    where p.owner_type = 'cook' and p.owner_id = p_cook_id
      and p.id not in (select (x ->> 'id')::uuid from jsonb_array_elements(p_photos) x);

  for v_item in
    select (x.value ->> 'id')::uuid as id, x.ordinality - 1 as sort_order,
           nullif(btrim(x.value ->> 'caption'), '') as caption,
           (x.value ->> 'width')::integer as width, (x.value ->> 'height')::integer as height,
           (x.value ->> 'taken_at')::timestamptz as taken_at,
           x.value ? 'edit' as has_edit,
           nullif(x.value -> 'edit', 'null'::jsonb) as edit
    from jsonb_array_elements(p_photos) with ordinality x
  loop
    select * into v_existing from public.photos p where p.id = v_item.id;
    if found then
      if v_existing.owner_type <> 'cook' or v_existing.owner_id <> p_cook_id or v_existing.user_id <> p_user then
        raise exception 'photo_id_taken' using errcode = '23505';
      end if;
      -- edit：沒有這個鍵是不動（舊版 App 不認得它，不能蓋掉），null 是清掉
      update public.photos set sort_order = v_item.sort_order, caption = v_item.caption,
        edit = case when v_item.has_edit then v_item.edit else edit end
        where id = v_item.id;
    else
      v_base := 'users/' || p_user || '/' || v_item.id;
      insert into public.photos (id, user_id, owner_type, owner_id, sort_order, caption,
                                 storage_path, feed_path, thumb_path, width, height, taken_at, edit)
        values (v_item.id, p_user, 'cook', p_cook_id, v_item.sort_order, v_item.caption,
                v_base || '.webp', v_base || '_feed.webp', v_base || '_thumb.webp',
                v_item.width, v_item.height, v_item.taken_at, v_item.edit);
    end if;
  end loop;
end;
$$;
create or replace function public.save_cook(p_id uuid, p_expected_updated_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_fields jsonb DEFAULT '{}'::jsonb, p_version jsonb DEFAULT NULL::jsonb, p_photos jsonb DEFAULT NULL::jsonb, p_sources jsonb DEFAULT NULL::jsonb, p_look_invites uuid[] DEFAULT NULL::uuid[]) RETURNS public.cooks
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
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
      "not_same_dish_key": { "type": ["string", "null"] },
      "photo_ratio": { "enum": ["tall", "square", "wide", null] }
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
          "taken_at": { "type": ["string", "null"] },
          "edit": { "type": ["object", "null"] }
        }
      }
    }', p_photos);
    -- edit 的格式（調色與裁切的參數）；不合格式一律回 invalid_argument: photos
    if exists (
      select 1 from jsonb_array_elements(p_photos) x
      where x ? 'edit' and jsonb_typeof(x -> 'edit') = 'object'
        and not extensions.jsonb_matches_schema(private.photo_edit_schema(), x -> 'edit')
    ) then
      raise exception 'invalid_argument: photos' using errcode = '22023', detail = 'edit';
    end if;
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
    insert into public.cooks (id, user_id, version_id, title, subtitle, body, cooked_on, visibility, distance, wish_id, not_same_dish_key, photo_ratio)
      values (
        p_id, v_user, v_version_id, coalesce(v_title, ''),
        private.clean_subtitle(p_fields ->> 'subtitle'),
        nullif(btrim(p_fields ->> 'body'), ''),
        coalesce((p_fields ->> 'cooked_on')::date, v_default_on, (now() at time zone 'Asia/Taipei')::date),
        coalesce(p_fields ->> 'visibility', v_default_visibility, 'friends'),
        p_fields ->> 'distance',
        v_wish,
        v_not_same,
        p_fields ->> 'photo_ratio'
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
      not_same_dish_key = case when p_fields ? 'not_same_dish_key' then v_not_same else c.not_same_dish_key end,
      photo_ratio = case when p_fields ? 'photo_ratio' then p_fields ->> 'photo_ratio' else c.photo_ratio end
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
$_$;

revoke execute on function public.save_cook(uuid, timestamptz, jsonb, jsonb, jsonb, jsonb, uuid[]) from public, anon, service_role;
grant execute on function public.save_cook(uuid, timestamptz, jsonb, jsonb, jsonb, jsonb, uuid[]) to authenticated;

---------------------------------------------------------------------------
-- 4. publish_cook
---------------------------------------------------------------------------

-- 多一個參數就是另一個函式：先拿掉舊的，免得兩個版本都帶預設值時呼叫變得模糊。
-- 新的參數放最後面、有預設值，舊版 App 用原本的具名參數呼叫照樣解析到這一個
drop function public.publish_cook(uuid, timestamptz);
create function public.publish_cook(p_id uuid, p_expected_updated_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_photos jsonb DEFAULT NULL::jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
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
  v_wish public.wishes;
  v_wish_first boolean := false;
  v_continued boolean := false;
  v_moment jsonb;
begin
  select * into v_cook from public.cooks c where c.id = p_id and c.user_id = v_user for update;
  if not found then
    raise exception 'cook_not_found' using errcode = 'P0002';
  end if;
  if v_cook.status = 'published' then
    return to_jsonb(v_cook) || jsonb_build_object('moment', null);
  end if;
  if p_expected_updated_at is not null and v_cook.updated_at <> p_expected_updated_at then
    raise exception 'cook_conflict' using errcode = 'P0001';
  end if;

  -- 編輯過的照片已經輸出成新的照片：換照片與發佈在同一個交易裡（後面失敗就整個復原）
  p_photos := nullif(p_photos, 'null'::jsonb);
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
    perform private.apply_cook_photos(v_user, p_id, p_photos);
  end if;

  select count(*) into v_photos from public.photos p where p.owner_type = 'cook' and p.owner_id = p_id;
  select c.max_photos_per_cook into v_max from public.app_config c;
  if btrim(v_cook.title) = '' then v_missing := array_append(v_missing, 'title'); end if;
  if v_cook.version_id is null then v_missing := array_append(v_missing, 'version'); end if;
  if v_photos < 1 or v_photos > v_max then v_missing := array_append(v_missing, 'photos'); end if;
  if cardinality(v_missing) > 0 then
    raise exception 'cook_incomplete' using errcode = '23514', detail = array_to_string(v_missing, ',');
  end if;
  -- 還有沒套用的編輯、或照片比例不符（舊版 App 打開選過比例或編輯過的草稿時會遇到）
  if private.cook_photos_pending(p_id) then
    raise exception 'photo_edits_pending' using errcode = '23514';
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

  -- 做菜的時刻：要在改成已發佈、標記想做之前判斷「以前有沒有過」
  if v_cook.wish_id is not null then
    -- 鎖住那則想做：兩份草稿同時發佈，只有一份算第一次
    select * into v_wish from public.wishes w
      where w.id = v_cook.wish_id and w.user_id = v_user and w.deleted_at is null
      for update;
    -- 每則想做各一次：以前發佈過的紀錄刪掉了也算做過
    v_wish_first := v_wish.id is not null and v_wish.cooked_cook_id is null and not exists (
      select 1 from public.cooks c where c.wish_id = v_wish.id and c.status = 'published' and c.id <> p_id);
  end if;
  -- 每一次接著朋友做都算（發佈後記成 continue 或 adopt 都一樣）
  v_continued := v_cont.id is not null;

  update public.cooks c set status = 'published', published_at = now() where c.id = p_id;

  -- 請朋友來看：發佈時才通知（要在 status 改成已發佈、posts 建好之後）
  perform private.send_look_invites(p_id);

  if v_cook.wish_id is not null then
    update public.wishes w set cooked_cook_id = p_id
      where w.id = v_cook.wish_id and w.user_id = v_user and w.deleted_at is null;
  end if;

  perform private.enqueue_organize_cook(p_id, interval '0');

  -- 一次只播一種：接著朋友做 ＞ 想做做到了 ＞ 同一道菜做第二次
  -- （接著朋友做時，想做照樣標成做過了，只是不播想做做到了的翻面）
  v_moment := case
    when v_continued then private.continued_moment(v_user, v_cont.source_cook_id)
    when v_wish_first then private.wish_done_moment(v_user, v_wish.id)
    else private.second_time_moment(p_id)
  end;

  select * into v_cook from public.cooks c where c.id = p_id;
  return to_jsonb(v_cook) || jsonb_build_object('moment', v_moment);
end;
$$;

revoke execute on function public.publish_cook(uuid, timestamptz, jsonb) from public, anon, service_role;
grant execute on function public.publish_cook(uuid, timestamptz, jsonb) to authenticated;

---------------------------------------------------------------------------
-- 5. update_cook
---------------------------------------------------------------------------

create or replace function public.update_cook(p_id uuid, p_expected_updated_at timestamp with time zone, p_fields jsonb DEFAULT '{}'::jsonb, p_sources jsonb DEFAULT NULL::jsonb, p_photos jsonb DEFAULT NULL::jsonb) RETURNS public.cooks
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
declare
  v_user uuid := private.require_active_user();
  v_cook public.cooks;
  v_title text;
  v_body text;
  v_subtitle text;
  v_text_changed boolean;
begin
  p_fields := coalesce(nullif(p_fields, 'null'::jsonb), '{}');
  p_sources := nullif(p_sources, 'null'::jsonb);
  perform private.assert_json_matches('fields', '{
    "type": "object", "additionalProperties": false,
    "properties": {
      "title": { "type": "string" },
      "subtitle": { "type": ["string", "null"] },
      "body": { "type": ["string", "null"] },
      "cooked_on": { "type": "string", "pattern": "^[0-9]{4}-[0-9]{2}-[0-9]{2}$" },
      "visibility": { "enum": ["friends", "private"] },
      "distance": { "enum": ["same", "tweak", "major", "remix", null] },
      "photo_ratio": { "enum": ["tall", "square", "wide", null] }
    }
  }', p_fields);
  p_photos := nullif(p_photos, 'null'::jsonb);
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

  select * into v_cook from public.cooks c where c.id = p_id and c.user_id = v_user for update;
  if not found then
    raise exception 'cook_not_found' using errcode = 'P0002';
  end if;
  if v_cook.status <> 'published' or v_cook.deleted_at is not null or v_cook.purged_at is not null then
    raise exception 'cook_not_editable' using errcode = '23514';
  end if;
  if v_cook.updated_at <> p_expected_updated_at then
    raise exception 'cook_conflict' using errcode = 'P0001';
  end if;

  v_title := case when p_fields ? 'title'
    then btrim(regexp_replace(p_fields ->> 'title', '\s*[\r\n]+\s*', ' ', 'g'))
    else v_cook.title end;
  if v_title = '' then
    raise exception 'cook_incomplete' using errcode = '23514', detail = 'title';
  end if;
  v_body := case when p_fields ? 'body' then nullif(btrim(p_fields ->> 'body'), '') else v_cook.body end;
  v_subtitle := case when p_fields ? 'subtitle' then private.clean_subtitle(p_fields ->> 'subtitle') else v_cook.subtitle end;
  v_text_changed := v_title is distinct from v_cook.title or v_body is distinct from v_cook.body
    or v_subtitle is distinct from v_cook.subtitle;

  update public.cooks c set
    title = v_title,
    subtitle = v_subtitle,
    body = v_body,
    cooked_on = coalesce((p_fields ->> 'cooked_on')::date, c.cooked_on),
    visibility = coalesce(p_fields ->> 'visibility', c.visibility),
    distance = case when p_fields ? 'distance' then p_fields ->> 'distance' else c.distance end,
    photo_ratio = case when p_fields ? 'photo_ratio' then p_fields ->> 'photo_ratio' else c.photo_ratio end,
    edited_at = case when v_text_changed then now() else c.edited_at end
  where c.id = p_id;

  -- 照片清單（完整清單）：和文字一起在這個交易裡存好。發佈後至少 1 張；上限與路徑檢查在 apply_cook_photos。
  -- 拿掉的照片只刪資料列，檔案由每週的孤兒照片檔掃描清掉。不動 published_at，動態上的位置不變。
  if p_photos is not null then
    if jsonb_array_length(p_photos) < 1 then
      raise exception 'cook_incomplete' using errcode = '23514', detail = 'photos';
    end if;
    perform private.apply_cook_photos(v_user, p_id, p_photos);
  end if;
  -- 帶了照片或改了比例：照片要符合比例（空的比例不檢查）
  if (p_photos is not null or p_fields ? 'photo_ratio') and private.cook_photos_pending(p_id) then
    raise exception 'photo_edits_pending' using errcode = '23514';
  end if;
  if p_sources is not null then
    perform private.apply_cook_sources(p_id, p_sources);
  end if;
  -- 「用了」：來源或日期有動時，整份再檢查一次（不晚於這一筆、最多 5 個）
  if p_sources is not null or p_fields ? 'cooked_on' then
    perform private.check_cook_uses(p_id);
  end if;

  if v_text_changed then
    update public.cook_diffs d set stale = true where d.cook_id = p_id;
    perform private.enqueue_organize_cook(p_id, interval '5 minutes');
  end if;

  select * into v_cook from public.cooks c where c.id = p_id;
  return v_cook;
end;
$_$;

revoke execute on function public.update_cook(uuid, timestamptz, jsonb, jsonb, jsonb) from public, anon, service_role;
grant execute on function public.update_cook(uuid, timestamptz, jsonb, jsonb, jsonb) to authenticated;
