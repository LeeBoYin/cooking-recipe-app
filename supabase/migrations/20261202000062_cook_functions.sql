-- 發紀錄與版本的函式（18 的 1-08；16 第五節〈發紀錄與版本〉〈想做與下次試試〉、第九節；05 完整性與穩定性規則）：
-- save_cook、publish_cook、update_cook、star_cook、set_version_label、delete_cook、restore_cook、my_dishes、version_history、
-- add_wish、delete_wish、restore_wish；private.match_dish（比對字典）與字典匯入後重新比對；每日維護的到期刪除與墓碑。
-- App 對這些表只能讀，寫入全部經這裡的函式（SECURITY DEFINER、固定 search_path、先確認登入與帳號啟用中）。
-- 階段一沒有好友與動態：publish_cook 不建 posts、不送通知；來源只收 ancestor。

---------------------------------------------------------------------------
-- 1. 共用的小函式
---------------------------------------------------------------------------

-- 登入而且帳號啟用中，回傳使用者 ID；否則 42501
create function private.require_active_user()
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
begin
  if v_user is null or not private.is_active_user() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return v_user;
end;
$$;

-- 參數的 JSON 格式用 pg_jsonschema 檢查，不符回 22023
create function private.assert_json_matches(p_name text, p_schema json, p_value jsonb)
returns void
language plpgsql
stable
set search_path = ''
as $$
begin
  if not extensions.jsonb_matches_schema(p_schema, p_value) then
    raise exception 'invalid_argument: %', p_name using errcode = '22023';
  end if;
end;
$$;

-- 背景整理（organize_cook）的排隊點。1-13 才接上 background_jobs 與 background-jobs 的任務，
-- 這裡先留好呼叫點：發佈時排（p_delay = 0）、發佈後補寫文字時排（p_delay = 5 分鐘，同一筆只排一個）。
create function private.enqueue_organize_cook(p_cook_id uuid, p_delay interval)
returns void
language plpgsql
set search_path = ''
as $$
begin
  null;
end;
$$;

---------------------------------------------------------------------------
-- 2. 菜名比對字典
---------------------------------------------------------------------------

-- 比對鍵的相似度索引用：名稱與別名接成一段文字。宣告成 immutable 才能放進索引
-- （帶 set search_path，所以不會被展開成裡面的 stable 函式）。背景整理挑「一道菜的候選」時用相似度排序（1-13）
create function private.dish_trgm_text(p_terms text[])
returns text
language sql
immutable
set search_path = ''
as $$
  select array_to_string(p_terms, ' ');
$$;

create index dishes_match_trgm on public.dishes
  using gin (private.dish_trgm_text(match_terms) extensions.gin_trgm_ops);

-- 菜名直接對字典的名稱或別名（正規化後完全相同）；對到淘汰的就跟著 replaced_by 走到現行的。對不到回 null
create function private.match_dish(p_title text)
returns text
language plpgsql
stable
set search_path = ''
as $$
declare
  v_term text := private.normalize_term(btrim(coalesce(p_title, '')));
  v_id text;
  v_next text;
  v_hops integer := 0;
begin
  if v_term = '' then
    return null;
  end if;
  select d.id into v_id from public.dishes d
    where d.match_terms @> array[v_term]
    order by d.deprecated, d.id
    limit 1;
  while v_id is not null and v_hops < 5 loop
    select d.replaced_by into v_next from public.dishes d
      where d.id = v_id and d.deprecated and d.replaced_by is not null;
    exit when v_next is null;
    v_id := v_next;
    v_hops := v_hops + 1;
  end loop;
  return v_id;
end;
$$;

-- 字典更新後，還沒有 dish_id 的版本再比對一次（不叫 AI）：原版用第一筆發佈的紀錄的菜名，另開的版本跟著原版
create function private.rematch_unmatched_versions()
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_count integer := 0;
  v_n integer;
begin
  with firsts as (
    select distinct on (v.id) v.id, c.title
    from public.versions v
    join public.cooks c on c.version_id = v.id and c.status = 'published' and c.purged_at is null
    where v.dish_id is null and v.branched_from_version_id is null
    order by v.id, c.published_at, c.id
  ), matched as (
    select f.id, private.match_dish(f.title) as dish_id from firsts f
  )
  update public.versions v set dish_id = m.dish_id, dish_matched_by = 'dictionary'
    from matched m
    where v.id = m.id and m.dish_id is not null;
  get diagnostics v_n = row_count;
  v_count := v_count + v_n;

  update public.versions b set dish_id = a.dish_id, dish_matched_by = a.dish_matched_by
    from public.versions a
    where b.branched_from_version_id = a.id and b.dish_id is null and a.dish_id is not null;
  get diagnostics v_n = row_count;
  return v_count + v_n;
end;
$$;

-- 匯入字典（同一個交易）之後立刻重新比對。原本的匯入函式改名成 import_dictionaries_core，
-- 之後要改匯入內容就改 core；部署與 pnpm db:reset 仍然呼叫 private.import_dictionaries
alter function private.import_dictionaries(jsonb) rename to import_dictionaries_core;

create function private.import_dictionaries(p_data jsonb)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_version text;
begin
  v_version := private.import_dictionaries_core(p_data);
  perform private.rematch_unmatched_versions();
  return v_version;
end;
$$;

revoke execute on function private.import_dictionaries(jsonb), private.import_dictionaries_core(jsonb),
  private.rematch_unmatched_versions(), private.match_dish(text), private.dish_trgm_text(text[]),
  private.enqueue_organize_cook(uuid, interval), private.assert_json_matches(text, json, jsonb),
  private.require_active_user()
  from public, anon, authenticated, service_role;

---------------------------------------------------------------------------
-- 3. 版本與紀錄的內部步驟
---------------------------------------------------------------------------

-- 沒有任何紀錄接著的版本（草稿換了版本、草稿丟掉之後）一起刪。版本不能單獨刪除，所以只清這種空的
create function private.drop_version_if_empty(p_version_id uuid)
returns void
language sql
set search_path = ''
as $$
  delete from public.versions v
  where v.id = p_version_id
    and not exists (select 1 from public.cooks c where c.version_id = v.id);
$$;

-- 紀錄要接在哪個版本：回傳版本 ID。
-- { id } 接在自己現有的版本；{ id, new: true, label?, branched_from? } 建立新版本（id 由手機產生，已經存在就當作重送、略過）。
-- 另開的版本（有 branched_from）一定要有名字；一律指向最早那個版本，而且那個版本要已經有發佈的紀錄。
create function private.resolve_cook_version(p_user uuid, p_version jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid := (p_version ->> 'id')::uuid;
  v_label text := nullif(btrim(p_version ->> 'label'), '');
  v_from uuid := (p_version ->> 'branched_from')::uuid;
  v_base uuid;
begin
  if exists (select 1 from public.versions v where v.id = v_id and v.user_id = p_user) then
    return v_id;
  end if;
  if not coalesce((p_version ->> 'new')::boolean, false) or exists (select 1 from public.versions v where v.id = v_id) then
    raise exception 'version_not_found' using errcode = 'P0002';
  end if;

  if v_from is not null then
    select coalesce(v.branched_from_version_id, v.id) into v_base
      from public.versions v where v.id = v_from and v.user_id = p_user;
    if v_base is null or not exists (
      select 1 from public.cooks c where c.version_id = v_base and c.status = 'published'
    ) then
      raise exception 'branch_source_invalid' using errcode = 'P0002',
        hint = '另開的版本要從自己、已經有發佈紀錄的版本開出來';
    end if;
    if v_label is null then
      raise exception 'version_label_required' using errcode = '23514';
    end if;
  end if;

  insert into public.versions (id, user_id, label, branched_from_version_id)
    values (v_id, p_user, v_label, v_base);
  return v_id;
end;
$$;

-- 照片清單（完整清單）：不在清單裡的刪除、新的建立、順序依清單。路徑由 ID 算出來，不信任手機送來的值
create function private.apply_cook_photos(p_user uuid, p_cook_id uuid, p_photos jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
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
           (x.value ->> 'taken_at')::timestamptz as taken_at
    from jsonb_array_elements(p_photos) with ordinality x
  loop
    select * into v_existing from public.photos p where p.id = v_item.id;
    if found then
      if v_existing.owner_type <> 'cook' or v_existing.owner_id <> p_cook_id or v_existing.user_id <> p_user then
        raise exception 'photo_id_taken' using errcode = '23505';
      end if;
      update public.photos set sort_order = v_item.sort_order, caption = v_item.caption where id = v_item.id;
    else
      v_base := 'users/' || p_user || '/' || v_item.id;
      insert into public.photos (id, user_id, owner_type, owner_id, sort_order, caption,
                                 storage_path, feed_path, thumb_path, width, height, taken_at)
        values (v_item.id, p_user, 'cook', p_cook_id, v_item.sort_order, v_item.caption,
                v_base || '.webp', v_base || '_feed.webp', v_base || '_thumb.webp',
                v_item.width, v_item.height, v_item.taken_at);
    end if;
  end loop;
end;
$$;

-- 參考了的清單（完整清單）。階段一只有 ancestor；continue（階段二）、adopt（階段三）到時候再放寬
create function private.apply_cook_sources(p_cook_id uuid, p_sources jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ids uuid[];
begin
  if exists (select 1 from jsonb_array_elements(p_sources) x where x ->> 'kind' <> 'ancestor') then
    raise exception 'source_kind_not_supported' using errcode = '22023';
  end if;
  select coalesce(array_agg(distinct (x ->> 'ancestor_id')::uuid), '{}') into v_ids
    from jsonb_array_elements(p_sources) x;
  if (select count(*) from public.ancestors a where a.id = any (v_ids)) <> cardinality(v_ids) then
    raise exception 'ancestor_not_found' using errcode = 'P0002';
  end if;

  delete from public.cook_sources s
    where s.cook_id = p_cook_id and s.kind = 'ancestor' and s.ancestor_id <> all (v_ids);
  insert into public.cook_sources (cook_id, kind, ancestor_id)
    select p_cook_id, 'ancestor', a from unnest(v_ids) a
    on conflict (cook_id, ancestor_id) do nothing;
end;
$$;

revoke execute on function private.drop_version_if_empty(uuid), private.resolve_cook_version(uuid, jsonb),
  private.apply_cook_photos(uuid, uuid, jsonb), private.apply_cook_sources(uuid, jsonb)
  from public, anon, authenticated, service_role;

---------------------------------------------------------------------------
-- 4. save_cook：新增或更新草稿
---------------------------------------------------------------------------
-- p_fields：只送有改的欄位（沒有的鍵不動；body、distance 給 null 是清掉）：
--   title、body、cooked_on（YYYY-MM-DD）、visibility（friends／private）、distance（same／tweak／major／remix）
-- p_version：接在哪個版本，見 private.resolve_cook_version；null 是不動
-- p_photos：完整的照片清單 [{ id, width, height, caption?, taken_at? }]；null 是不動，[] 是全部拿掉
-- p_sources：完整的參考清單 [{ kind: 'ancestor', ancestor_id }]；null 是不動
-- p_expected_updated_at：修改時帶讀取時的 updated_at，不一致就拒絕（cook_conflict）。
--   新增時不帶；新增重送（紀錄已經在、而且建立之後沒動過）也算成功
create function public.save_cook(
  p_id uuid,
  p_expected_updated_at timestamptz default null,
  p_fields jsonb default '{}',
  p_version jsonb default null,
  p_photos jsonb default null,
  p_sources jsonb default null
)
returns public.cooks
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
  v_cook public.cooks;
  v_found boolean;
  v_version_id uuid;
  v_title text;
  v_default_on date;
  v_default_visibility text;
begin
  p_fields := coalesce(nullif(p_fields, 'null'::jsonb), '{}');
  p_version := nullif(p_version, 'null'::jsonb);
  p_photos := nullif(p_photos, 'null'::jsonb);
  p_sources := nullif(p_sources, 'null'::jsonb);

  perform private.assert_json_matches('fields', '{
    "type": "object", "additionalProperties": false,
    "properties": {
      "title": { "type": ["string", "null"] },
      "body": { "type": ["string", "null"] },
      "cooked_on": { "type": "string", "pattern": "^[0-9]{4}-[0-9]{2}-[0-9]{2}$" },
      "visibility": { "enum": ["friends", "private"] },
      "distance": { "enum": ["same", "tweak", "major", "remix", null] }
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
    insert into public.cooks (id, user_id, version_id, title, body, cooked_on, visibility, distance)
      values (
        p_id, v_user, v_version_id, coalesce(v_title, ''),
        nullif(btrim(p_fields ->> 'body'), ''),
        coalesce((p_fields ->> 'cooked_on')::date, v_default_on, (now() at time zone 'Asia/Taipei')::date),
        coalesce(p_fields ->> 'visibility', v_default_visibility, 'friends'),
        p_fields ->> 'distance'
      );
  else
    update public.cooks c set
      version_id = v_version_id,
      title = v_title,
      body = case when p_fields ? 'body' then nullif(btrim(p_fields ->> 'body'), '') else c.body end,
      cooked_on = coalesce((p_fields ->> 'cooked_on')::date, c.cooked_on),
      visibility = coalesce(p_fields ->> 'visibility', c.visibility),
      distance = case when p_fields ? 'distance' then p_fields ->> 'distance' else c.distance end
    where c.id = p_id;
  end if;

  if p_photos is not null then
    perform private.apply_cook_photos(v_user, p_id, p_photos);
  end if;
  if p_sources is not null then
    perform private.apply_cook_sources(p_id, p_sources);
  end if;

  -- 草稿換了版本：原本空的新版本一起刪
  if v_found and v_cook.version_id is not null and v_cook.version_id is distinct from v_version_id then
    perform private.drop_version_if_empty(v_cook.version_id);
  end if;

  select * into v_cook from public.cooks c where c.id = p_id;
  return v_cook;
end;
$$;

---------------------------------------------------------------------------
-- 5. publish_cook：發佈
---------------------------------------------------------------------------
-- 檢查菜名、版本、1–10 張照片（缺的寫在 detail：title、version、photos），否則 cook_incomplete。
-- 版本的第一筆發佈時算版本的衍生欄位：dish_id（菜名比對字典；另開的版本從原版帶過來）、場地（階段一是自己）。
-- p_wish：從哪一筆想做開始的，把它的 cooked_cook_id 設成這筆。已經發佈的重送直接回傳，不重做。
-- 階段二起同一個交易建 posts、送通知；階段三起 private.queue_comparisons。
create function public.publish_cook(
  p_id uuid,
  p_wish uuid default null,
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
    update public.versions v set
      dish_id = v_dish,
      dish_matched_by = v_matched_by,
      venue_user_id = coalesce(v.venue_user_id, v_user)
    where v.id = v_version.id;
  end if;

  update public.cooks c set status = 'published', published_at = now() where c.id = p_id;

  if p_wish is not null then
    update public.wishes w set cooked_cook_id = p_id
      where w.id = p_wish and w.user_id = v_user and w.deleted_at is null;
    if not found then
      raise exception 'wish_not_found' using errcode = 'P0002';
    end if;
  end if;

  perform private.enqueue_organize_cook(p_id, interval '0');

  select * into v_cook from public.cooks c where c.id = p_id;
  return v_cook;
end;
$$;

---------------------------------------------------------------------------
-- 6. update_cook：發佈後補寫
---------------------------------------------------------------------------
-- p_fields：title、body、cooked_on、visibility、distance（同 save_cook，title 不能清空）。
-- p_sources：參考連結的完整清單（朋友的來源不能改）；null 是不動。
-- 比對 updated_at。菜名或文字改了：填 edited_at、把 cook_diffs.stale 設成真、5 分鐘後排 organize_cook
create function public.update_cook(
  p_id uuid,
  p_expected_updated_at timestamptz,
  p_fields jsonb default '{}',
  p_sources jsonb default null
)
returns public.cooks
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
  v_cook public.cooks;
  v_title text;
  v_body text;
  v_text_changed boolean;
begin
  p_fields := coalesce(nullif(p_fields, 'null'::jsonb), '{}');
  p_sources := nullif(p_sources, 'null'::jsonb);
  perform private.assert_json_matches('fields', '{
    "type": "object", "additionalProperties": false,
    "properties": {
      "title": { "type": "string" },
      "body": { "type": ["string", "null"] },
      "cooked_on": { "type": "string", "pattern": "^[0-9]{4}-[0-9]{2}-[0-9]{2}$" },
      "visibility": { "enum": ["friends", "private"] },
      "distance": { "enum": ["same", "tweak", "major", "remix", null] }
    }
  }', p_fields);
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
  v_text_changed := v_title is distinct from v_cook.title or v_body is distinct from v_cook.body;

  update public.cooks c set
    title = v_title,
    body = v_body,
    cooked_on = coalesce((p_fields ->> 'cooked_on')::date, c.cooked_on),
    visibility = coalesce(p_fields ->> 'visibility', c.visibility),
    distance = case when p_fields ? 'distance' then p_fields ->> 'distance' else c.distance end,
    edited_at = case when v_text_changed then now() else c.edited_at end
  where c.id = p_id;

  if p_sources is not null then
    perform private.apply_cook_sources(p_id, p_sources);
  end if;

  if v_text_changed then
    update public.cook_diffs d set stale = true where d.cook_id = p_id;
    perform private.enqueue_organize_cook(p_id, interval '5 minutes');
  end if;

  select * into v_cook from public.cooks c where c.id = p_id;
  return v_cook;
end;
$$;

---------------------------------------------------------------------------
-- 7. 標星、版本名稱
---------------------------------------------------------------------------

-- p_cook 是 null 就是拿掉星；紀錄要屬於這個版本、已發佈、沒刪除
create function public.star_cook(p_version uuid, p_cook uuid default null)
returns public.versions
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
  v_version public.versions;
begin
  select * into v_version from public.versions v where v.id = p_version and v.user_id = v_user for update;
  if not found then
    raise exception 'version_not_found' using errcode = 'P0002';
  end if;
  if p_cook is not null and not exists (
    select 1 from public.cooks c
    where c.id = p_cook and c.version_id = p_version and c.user_id = v_user
      and c.status = 'published' and c.deleted_at is null and c.purged_at is null
  ) then
    raise exception 'cook_not_in_version' using errcode = '23514';
  end if;
  update public.versions v set starred_cook_id = p_cook where v.id = p_version returning * into v_version;
  return v_version;
end;
$$;

-- 空字串、null 是拿掉名稱（預設的版本沒有名稱）；另開的版本不能改成空的
create function public.set_version_label(p_version uuid, p_label text)
returns public.versions
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
  v_version public.versions;
  v_label text := nullif(btrim(coalesce(p_label, '')), '');
begin
  select * into v_version from public.versions v where v.id = p_version and v.user_id = v_user for update;
  if not found then
    raise exception 'version_not_found' using errcode = 'P0002';
  end if;
  if v_label is null and v_version.branched_from_version_id is not null then
    raise exception 'version_label_required' using errcode = '23514';
  end if;
  update public.versions v set label = v_label where v.id = p_version returning * into v_version;
  return v_version;
end;
$$;

---------------------------------------------------------------------------
-- 8. 刪除與復原
---------------------------------------------------------------------------

-- 已發佈的：軟刪除，保留期限內可以從「最近刪除」復原（已經刪除的重送沒有影響）。
-- 草稿：直接真正刪除（不進最近刪除）；照片資料列由觸發器一起刪，沒有其他紀錄的新版本也一起刪
create function public.delete_cook(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
  v_cook public.cooks;
begin
  select * into v_cook from public.cooks c where c.id = p_id and c.user_id = v_user for update;
  if not found then
    raise exception 'cook_not_found' using errcode = 'P0002';
  end if;
  if v_cook.status = 'draft' then
    delete from public.cooks c where c.id = p_id;
    if v_cook.version_id is not null then
      perform private.drop_version_if_empty(v_cook.version_id);
    end if;
  else
    update public.cooks c set deleted_at = coalesce(c.deleted_at, now()) where c.id = p_id;
  end if;
end;
$$;

-- 保留期限（app_config.soft_delete_retention_days）內可以復原；到期或已經變墓碑的不行
create function public.restore_cook(p_id uuid)
returns public.cooks
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
  v_cook public.cooks;
begin
  select * into v_cook from public.cooks c where c.id = p_id and c.user_id = v_user for update;
  if not found then
    raise exception 'cook_not_found' using errcode = 'P0002';
  end if;
  if v_cook.deleted_at is null then
    return v_cook;
  end if;
  if v_cook.purged_at is not null
     or v_cook.deleted_at < now() - make_interval(days => (select a.soft_delete_retention_days from public.app_config a)) then
    raise exception 'cook_not_restorable' using errcode = '23514';
  end if;
  update public.cooks c set deleted_at = null where c.id = p_id returning * into v_cook;
  return v_cook;
end;
$$;

---------------------------------------------------------------------------
-- 9. 我的菜、成長紀錄（只讀）
---------------------------------------------------------------------------

-- 我的菜：依 coalesce(dish_id, branched_from_version_id, id) 分組（AI 還沒認出是哪道菜時，另開的版本也排在原版旁邊）。
-- 只算已發佈、沒刪除的紀錄。每組回傳：代表照（標星的那筆的第一張，沒有星就是最近一筆）、最近一次、第一次做的日期、
-- 各版本（名字：label，沒有就用標星那筆的菜名，沒有星就用最近一筆的菜名）。依最近一次由新到舊
create function public.my_dishes()
returns table (
  group_key text,
  dish_id text,
  dish_name text,
  cover_cook_id uuid,
  cover_photo_id uuid,
  cover_thumb_path text,
  last_cook_id uuid,
  last_cooked_on date,
  last_title text,
  first_cooked_on date,
  cook_count integer,
  versions jsonb
)
language sql
stable
security definer
set search_path = ''
as $$
  with me as (select (select auth.uid()) as id),
  pc as (
    select c.id, c.version_id, c.title, c.cooked_on, c.published_at
    from public.cooks c, me
    where c.user_id = me.id and c.status = 'published' and c.deleted_at is null and c.purged_at is null
  ),
  vv as (
    select v.id, v.label, v.starred_cook_id, v.created_at, v.branched_from_version_id is not null as branched,
           coalesce(v.dish_id, v.branched_from_version_id::text, v.id::text) as gkey
    from public.versions v, me
    where v.user_id = me.id and exists (select 1 from pc where pc.version_id = v.id)
  ),
  ranked as (
    select pc.id, pc.version_id, pc.title, pc.cooked_on, vv.gkey,
           row_number() over (partition by vv.gkey order by pc.cooked_on desc, pc.published_at desc, pc.id desc) as g_rank
    from pc join vv on vv.id = pc.version_id
  ),
  ver as (
    select vv.id, vv.gkey, vv.label, vv.created_at, vv.branched, rep.id as rep_cook_id, rep.title as rep_title,
           rep.cooked_on as rep_cooked_on, rep.is_star,
           (select count(*)::int from pc where pc.version_id = vv.id) as n
    from vv
    cross join lateral (
      select pc.id, pc.title, pc.cooked_on, coalesce(pc.id = vv.starred_cook_id, false) as is_star
      from pc where pc.version_id = vv.id
      order by coalesce(pc.id = vv.starred_cook_id, false) desc, pc.cooked_on desc, pc.published_at desc, pc.id desc
      limit 1
    ) rep
  ),
  grp as (
    select r.gkey, min(r.cooked_on) as first_on, count(*)::int as n,
           max(r.id::text) filter (where r.g_rank = 1)::uuid as last_cook_id
    from ranked r group by r.gkey
  ),
  cover as (
    select distinct on (ve.gkey) ve.gkey, ve.rep_cook_id as cook_id
    from ver ve order by ve.gkey, ve.is_star desc, ve.rep_cooked_on desc, ve.rep_cook_id desc
  )
  select g.gkey, d.id, d.name, cv.cook_id, ph.id, ph.thumb_path,
         g.last_cook_id, lc.cooked_on, lc.title, g.first_on, g.n,
         (select jsonb_agg(jsonb_build_object(
             'version_id', ve.id, 'label', ve.label, 'name', coalesce(ve.label, ve.rep_title),
             'starred', ve.is_star, 'cook_count', ve.n, 'branched', ve.branched
           ) order by ve.branched, ve.created_at, ve.id)
          from ver ve where ve.gkey = g.gkey)
  from grp g
  join pc lc on lc.id = g.last_cook_id
  join cover cv on cv.gkey = g.gkey
  left join public.dishes d on d.id = g.gkey
  left join lateral (
    select p.id, p.thumb_path from public.photos p
    where p.owner_type = 'cook' and p.owner_id = cv.cook_id
    order by p.sort_order limit 1
  ) ph on true
  order by lc.cooked_on desc, g.last_cook_id desc;
$$;

-- 成長紀錄：一個版本已發佈、沒刪除的紀錄，由新到舊（照 cooked_on）。看得到那筆紀錄的人才讀得到（can_view_cook）。
-- 每筆帶：代表照（第一張）與張數、參考了什麼（階段一只有連結；階段二起朋友的名字經 identity_level）、
-- 整理過的差異標籤（cook_diffs；還沒整理出來是 null）
create function public.version_history(p_version uuid)
returns table (
  cook_id uuid,
  title text,
  body text,
  cooked_on date,
  distance text,
  visibility text,
  published_at timestamptz,
  edited_at timestamptz,
  is_starred boolean,
  photo_count integer,
  cover_photo_id uuid,
  cover_thumb_path text,
  cover_feed_path text,
  sources jsonb,
  diff jsonb
)
language sql
stable
security definer
set search_path = ''
as $$
  select c.id, c.title, c.body, c.cooked_on, c.distance, c.visibility, c.published_at, c.edited_at,
         coalesce(c.id = v.starred_cook_id, false),
         (select count(*)::int from public.photos p where p.owner_type = 'cook' and p.owner_id = c.id),
         ph.id, ph.thumb_path, ph.feed_path,
         coalesce((
           select jsonb_agg(jsonb_build_object(
             'kind', s.kind,
             'ancestor', jsonb_build_object(
               'id', a.id, 'url', a.url, 'kind', a.kind, 'title', a.title, 'thumbnail_url', a.thumbnail_url,
               'site_name', a.site_name, 'domain', a.domain, 'embeddable', a.embeddable, 'fetch_status', a.fetch_status)
           ) order by s.created_at, s.id)
           from public.cook_sources s join public.ancestors a on a.id = s.ancestor_id
           where s.cook_id = c.id and s.kind = 'ancestor'
         ), '[]'::jsonb),
         (select jsonb_build_object(
            'labels', (select coalesce(jsonb_agg(ch ->> 'label' order by o), '[]'::jsonb)
                       from jsonb_array_elements(d.data -> 'changes') with ordinality t (ch, o)),
            'ai_distance', d.ai_distance, 'stale', d.stale)
          from public.cook_diffs d where d.cook_id = c.id)
  from public.cooks c
  join public.versions v on v.id = c.version_id
  left join lateral (
    select p.id, p.thumb_path, p.feed_path from public.photos p
    where p.owner_type = 'cook' and p.owner_id = c.id order by p.sort_order limit 1
  ) ph on true
  where c.version_id = p_version
    and c.status = 'published' and c.deleted_at is null and c.purged_at is null
    and private.can_view_cook((select auth.uid()), c.id)
  order by c.cooked_on desc, c.published_at desc, c.id desc;
$$;

---------------------------------------------------------------------------
-- 10. 想做（階段一不含分享：沒有動態，shared_to_feed 一律 false）
---------------------------------------------------------------------------

-- 收進想做。title 必填（從祖先或朋友的紀錄來時由手機帶入）。
-- 來源：p_source_cook_id（朋友的紀錄，要看得到、不是自己的；階段一沒有好友，所以都被拒絕）、p_ancestor_id、p_dish_id；
-- dish_id 沒給就從來源紀錄的版本帶。新增重送（ID 已經是自己的）直接回傳
create function public.add_wish(
  p_id uuid,
  p_title text,
  p_note text default null,
  p_ancestor_id uuid default null,
  p_dish_id text default null,
  p_source_cook_id uuid default null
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

  insert into public.wishes (id, user_id, title, note, dish_id, source_cook_id, ancestor_id)
    values (p_id, v_user, v_title, nullif(btrim(p_note), ''), v_dish, p_source_cook_id, p_ancestor_id)
    returning * into v_wish;
  return v_wish;
end;
$$;

create function public.delete_wish(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
begin
  update public.wishes w set deleted_at = coalesce(w.deleted_at, now()) where w.id = p_id and w.user_id = v_user;
  if not found then
    raise exception 'wish_not_found' using errcode = 'P0002';
  end if;
end;
$$;

create function public.restore_wish(p_id uuid)
returns public.wishes
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
  v_wish public.wishes;
begin
  select * into v_wish from public.wishes w where w.id = p_id and w.user_id = v_user for update;
  if not found then
    raise exception 'wish_not_found' using errcode = 'P0002';
  end if;
  if v_wish.deleted_at is null then
    return v_wish;
  end if;
  if v_wish.deleted_at < now() - make_interval(days => (select a.soft_delete_retention_days from public.app_config a)) then
    raise exception 'wish_not_restorable' using errcode = '23514';
  end if;
  update public.wishes w set deleted_at = null where w.id = p_id returning * into v_wish;
  return v_wish;
end;
$$;

---------------------------------------------------------------------------
-- 11. 每日維護：到期的紀錄與想做（05〈刪除〉）
---------------------------------------------------------------------------

-- 有沒有人參考這一筆紀錄（有人參考的紀錄只能變墓碑、不能真正刪除）。
-- 階段二加 cook_sources.source_cook_id（接著做、收下）、階段三加 try_laters.source_cook_id 時，在這裡補
create function private.cook_is_referenced(p_cook_id uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (select 1 from public.wishes w where w.source_cook_id = p_cook_id)
      or exists (select 1 from public.versions v where v.continued_from_cook_id = p_cook_id);
$$;

-- 想做：軟刪除超過保留期限就整筆刪除（階段二起連同動態、留言、反應）
create function private.purge_deleted_wishes()
returns void
language sql
set search_path = ''
as $$
  delete from public.wishes w
  where w.deleted_at < now() - make_interval(days => (select a.soft_delete_retention_days from public.app_config a));
$$;

-- 紀錄：軟刪除超過保留期限。沒有人參考就整筆刪除（連同照片資料列、來源、差異；版本空了就一起刪）；
-- 有人參考就留下墓碑：清掉菜名、內容、照片、差異、標星，填 purged_at，保留 ID、版本與血緣
create function private.purge_deleted_cooks()
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_cook record;
begin
  for v_cook in
    select c.id, c.version_id from public.cooks c
    where c.deleted_at < now() - make_interval(days => (select a.soft_delete_retention_days from public.app_config a))
      and c.purged_at is null
  loop
    if private.cook_is_referenced(v_cook.id) then
      update public.versions v set starred_cook_id = null where v.starred_cook_id = v_cook.id;
      delete from public.photos p where p.owner_type = 'cook' and p.owner_id = v_cook.id;
      delete from public.cook_diffs d where d.cook_id = v_cook.id;
      update public.cooks c set title = '', body = null, purged_at = now() where c.id = v_cook.id;
    else
      delete from public.cooks c where c.id = v_cook.id;
      if v_cook.version_id is not null then
        perform private.drop_version_if_empty(v_cook.version_id);
      end if;
    end if;
  end loop;
end;
$$;

revoke execute on function private.cook_is_referenced(uuid), private.purge_deleted_wishes(), private.purge_deleted_cooks()
  from public, anon, authenticated, service_role;

create or replace function private.run_daily_maintenance()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_step text;
  v_failed boolean := false;
begin
  -- 想做先處理：到期被刪掉之後，它參考的紀錄才可能真正刪除
  foreach v_step in array array['purge_old_error_logs', 'purge_old_ai_usage', 'purge_deleted_wishes', 'purge_deleted_cooks'] loop
    begin
      execute format('select private.%I()', v_step);
    exception when others then
      v_failed := true;
      perform private.log_error('cron', 'daily_maintenance_failed', v_step, 'critical');
    end;
  end loop;

  if not v_failed then
    perform private.log_error('cron', 'daily_maintenance_ok', 'daily_maintenance', 'info');
  end if;
end;
$$;

---------------------------------------------------------------------------
-- 12. 權限：只給登入的人
---------------------------------------------------------------------------

revoke execute on function
  public.save_cook(uuid, timestamptz, jsonb, jsonb, jsonb, jsonb),
  public.publish_cook(uuid, uuid, timestamptz),
  public.update_cook(uuid, timestamptz, jsonb, jsonb),
  public.star_cook(uuid, uuid),
  public.set_version_label(uuid, text),
  public.delete_cook(uuid),
  public.restore_cook(uuid),
  public.my_dishes(),
  public.version_history(uuid),
  public.add_wish(uuid, text, text, uuid, text, uuid),
  public.delete_wish(uuid),
  public.restore_wish(uuid)
  from public, anon, service_role;

grant execute on function
  public.save_cook(uuid, timestamptz, jsonb, jsonb, jsonb, jsonb),
  public.publish_cook(uuid, uuid, timestamptz),
  public.update_cook(uuid, timestamptz, jsonb, jsonb),
  public.star_cook(uuid, uuid),
  public.set_version_label(uuid, text),
  public.delete_cook(uuid),
  public.restore_cook(uuid),
  public.my_dishes(),
  public.version_history(uuid),
  public.add_wish(uuid, text, text, uuid, text, uuid),
  public.delete_wish(uuid),
  public.restore_wish(uuid)
  to authenticated;
