-- 階段一的資料表與權限（18 的 1-07；05 Dish～Wish、Photo、UserSettings；16 第三、四節）：
-- versions、cooks、cook_sources（只有 ancestor）、ancestors、wishes、cook_diffs，
-- dishes 補 emerged_from_version_id，photos 的擁有者改成 cook／avatar，user_settings 的新欄位，照片的 Storage 規則。
-- 這一段只做資料表、檢查與 RLS：App 對這些表一律只能讀（wishes 的 note 例外），
-- 寫入全部經資料庫函式（save_cook 等，1-08 起）。階段一沒有好友，所以「看得到」都只有本人；
-- 階段二加好友與場地規則時，只改 private.can_view_cook 這一個函式。

---------------------------------------------------------------------------
-- 1. 系統設定：照片張數上限、文字長度上限
---------------------------------------------------------------------------

alter table public.app_config
  drop constraint app_config_text_limits_check;

alter table public.app_config
  add column max_photos_per_cook integer not null default 10
    check (max_photos_per_cook between 1 and 10);

alter table public.app_config
  alter column text_limits set default
    '{"title": 40, "body": 3000, "wish_note": 500, "comment": 500, "bio": 100, "version_label": 20, "photo_caption": 20}';

update public.app_config set text_limits =
  '{"title": 40, "body": 3000, "wish_note": 500, "comment": 500, "bio": 100, "version_label": 20, "photo_caption": 20}';

alter table public.app_config
  add constraint app_config_text_limits_check check (extensions.jsonb_matches_schema(
    '{
      "type": "object",
      "required": ["title", "body", "wish_note", "comment", "bio", "version_label", "photo_caption"],
      "additionalProperties": { "type": "integer", "minimum": 1 }
    }',
    text_limits
  ));

-- 使用者內容的長度依 app_config.text_limits 檢查（資料表的觸發器與資料庫函式共用，所以不管從哪裡寫都會擋）。
-- 超過時回 22001，detail 寫出上限與超過幾個字，前端據此告訴使用者還差多少。
create function private.assert_text_limit(p_key text, p_value text)
returns void
language plpgsql
stable
set search_path = ''
as $$
declare
  v_limit integer;
  v_length integer;
begin
  if p_value is null then
    return;
  end if;
  select (c.text_limits ->> p_key)::integer into v_limit from public.app_config c;
  v_length := char_length(p_value);
  if v_length > v_limit then
    raise exception 'text_too_long: %', p_key using errcode = '22001',
      detail = format('limit %s, over %s', v_limit, v_length - v_limit);
  end if;
end;
$$;

---------------------------------------------------------------------------
-- 2. 使用者設定的新欄位（05 UserSettings）
---------------------------------------------------------------------------

alter table public.user_settings
  add column theme text not null default 'system' check (theme in ('system', 'light', 'dark')),
  add column default_visibility text not null default 'friends' check (default_visibility in ('friends', 'private')),
  add column share_wish_by_default boolean not null default true,
  -- 每一類通知的開關，鍵是通知類型的代碼，沒設定的當作開啟
  add column notify jsonb not null default '{"schemaVersion": 1}'
    check (extensions.jsonb_matches_schema(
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
          "invitee_joined": { "type": "boolean" },
          "friend_request": { "type": "boolean" },
          "try_later_your_cook": { "type": "boolean" },
          "adopted_your_cook": { "type": "boolean" }
        }
      }',
      notify
    ));

grant update (theme, default_visibility, share_wish_by_default, notify) on public.user_settings to authenticated;

---------------------------------------------------------------------------
-- 3. 版本（versions）
---------------------------------------------------------------------------
-- 一個人對一道菜的做法。內容都在紀錄上，版本只記名字、屬於哪道菜、標星、場地。
-- 不能單獨刪除（最後一筆紀錄真正刪除時才跟著刪），所以沒有 deleted_at。
-- starred_cook_id、continued_from_cook_id 的外鍵等 cooks 建好再加。

create table public.versions (
  id uuid primary key check (private.is_uuid_v7(id)),
  -- 刪除帳號時留空（有人參考的紀錄會留下墓碑，版本跟著留）
  user_id uuid references auth.users (id) on delete set null,
  dish_id text references public.dishes (id) on delete restrict,
  dish_matched_by text check (dish_matched_by in ('dictionary', 'ai', 'admin')),
  label text check (btrim(label) <> ''),
  branched_from_version_id uuid references public.versions (id) on delete set null,
  starred_cook_id uuid,
  continued_from_cook_id uuid,
  venue_user_id uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- 對得到一道菜才記是誰對的
  check ((dish_id is null) = (dish_matched_by is null)),
  -- 另開的版本一定要有名字
  check (branched_from_version_id is null or label is not null),
  check (branched_from_version_id is distinct from id)
);

create index versions_user on public.versions (user_id);
create index versions_dish on public.versions (dish_id) where dish_id is not null;
create index versions_branched_from on public.versions (branched_from_version_id) where branched_from_version_id is not null;

-- 一道菜：新長出來的菜記得從哪個版本長出來（階段三才會有 emerged 的資料列）
alter table public.dishes
  add column emerged_from_version_id uuid references public.versions (id) on delete set null,
  add constraint dishes_emerged_from_check check (origin = 'emerged' or emerged_from_version_id is null);

---------------------------------------------------------------------------
-- 4. 紀錄（cooks）
---------------------------------------------------------------------------

create table public.cooks (
  id uuid primary key check (private.is_uuid_v7(id)),
  -- 刪除帳號時留空：有人參考的紀錄變成墓碑
  user_id uuid references auth.users (id) on delete set null,
  -- 草稿可以還沒決定接在哪個版本；有紀錄的版本不能刪
  version_id uuid references public.versions (id) on delete restrict,
  -- 草稿可以還沒寫菜名；墓碑清掉菜名
  title text not null default '',
  body text,
  cooked_on date not null,
  status text not null default 'draft' check (status in ('draft', 'published')),
  visibility text not null default 'friends' check (visibility in ('friends', 'private')),
  distance text check (distance in ('same', 'tweak', 'major', 'remix')),
  published_at timestamptz,
  edited_at timestamptz,
  purged_at timestamptz,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((status = 'published') = (published_at is not null)),
  -- 發佈的一定接在某個版本（照片張數、菜名在 publish_cook 檢查）
  check (status = 'draft' or version_id is not null),
  check (status = 'draft' or purged_at is not null or btrim(title) <> ''),
  -- 墓碑只剩 ID、版本與血緣
  check (purged_at is null or (title = '' and body is null))
);

create index cooks_version on public.cooks (version_id) where version_id is not null;
create index cooks_version_published on public.cooks (version_id, cooked_on desc)
  where status = 'published' and deleted_at is null;
create index cooks_drafts on public.cooks (user_id) where status = 'draft';
-- 「最近刪除」與到期清理
create index cooks_deleted on public.cooks (user_id, deleted_at) where deleted_at is not null;

alter table public.versions
  add constraint versions_starred_cook_fkey foreign key (starred_cook_id)
    references public.cooks (id) on delete set null deferrable initially deferred,
  add constraint versions_continued_from_cook_fkey foreign key (continued_from_cook_id)
    references public.cooks (id) on delete set null;

-- 版本的觸發器：另開的版本指向「自己的、而且本身不是另開的」版本；標星的紀錄要屬於這個版本
create function private.versions_before_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.assert_text_limit('version_label', new.label);

  if new.branched_from_version_id is not null and not exists (
    select 1 from public.versions v
    where v.id = new.branched_from_version_id
      and v.branched_from_version_id is null
      and v.user_id is not distinct from new.user_id
  ) then
    raise exception 'invalid_branch_source' using errcode = '23514',
      hint = '另開的版本要從自己的、不是另開的版本開出來';
  end if;

  if new.starred_cook_id is not null and not exists (
    select 1 from public.cooks c where c.id = new.starred_cook_id and c.version_id = new.id
  ) then
    raise exception 'starred_cook_not_in_version' using errcode = '23514';
  end if;

  return new;
end;
$$;

create trigger versions_before_write before insert or update on public.versions
  for each row execute function private.versions_before_write();
create trigger set_timestamps before update on public.versions
  for each row execute function private.set_timestamps();

-- 紀錄的觸發器：長度檢查；接的版本要是自己的
create function private.cooks_before_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.assert_text_limit('title', new.title);
  perform private.assert_text_limit('body', new.body);

  if new.version_id is not null and new.user_id is not null and not exists (
    select 1 from public.versions v where v.id = new.version_id and v.user_id = new.user_id
  ) then
    raise exception 'cook_version_not_owned' using errcode = '23514',
      hint = '紀錄只能接在自己的版本後面';
  end if;

  if tg_op = 'UPDATE' and old.user_id is not null and new.user_id is not null and old.user_id <> new.user_id then
    raise exception 'cook_owner_immutable' using errcode = '23514';
  end if;

  return new;
end;
$$;

create trigger cooks_before_write before insert or update on public.cooks
  for each row execute function private.cooks_before_write();
create trigger set_timestamps before update on public.cooks
  for each row execute function private.set_timestamps();

---------------------------------------------------------------------------
-- 5. 外面的祖先（ancestors，全站共用）與紀錄參考了什麼（cook_sources）
---------------------------------------------------------------------------

create table public.ancestors (
  id uuid primary key default private.uuid_v7() check (private.is_uuid_v7(id)),
  key text not null unique check (btrim(key) <> '' and char_length(key) <= 600),
  url text not null check (url ~ '^https?://' and char_length(url) <= 2000),
  kind text not null check (kind in ('video', 'article', 'post', 'link')),
  title text check (char_length(title) <= 300),
  thumbnail_url text check (thumbnail_url ~ '^https?://' and char_length(thumbnail_url) <= 2000),
  site_name text check (char_length(site_name) <= 100),
  domain text not null check (btrim(domain) <> '' and char_length(domain) <= 253),
  embeddable boolean not null default false,
  fetch_status text not null check (fetch_status in ('ok', 'partial', 'failed')),
  fetched_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger set_timestamps before update on public.ancestors
  for each row execute function private.set_timestamps();

-- 階段一只有 ancestor；continue（階段二）、adopt（階段三）到時候再放寬檢查並加欄位
create table public.cook_sources (
  id uuid primary key default private.uuid_v7() check (private.is_uuid_v7(id)),
  cook_id uuid not null references public.cooks (id) on delete cascade,
  kind text not null check (kind in ('ancestor')),
  ancestor_id uuid references public.ancestors (id) on delete restrict,
  created_at timestamptz not null default now(),
  check (kind <> 'ancestor' or ancestor_id is not null),
  -- 同一個來源只記一次
  unique (cook_id, ancestor_id)
);

create index cook_sources_ancestor on public.cook_sources (ancestor_id) where ancestor_id is not null;

---------------------------------------------------------------------------
-- 6. 想做（wishes）
---------------------------------------------------------------------------

create table public.wishes (
  id uuid primary key check (private.is_uuid_v7(id)),
  user_id uuid not null references auth.users (id) on delete cascade,
  title text not null check (btrim(title) <> ''),
  note text check (btrim(note) <> ''),
  dish_id text references public.dishes (id) on delete set null,
  -- 從朋友的哪一筆紀錄收進來（階段二才有）；有人收進想做的紀錄不能真正刪除，只能變墓碑
  source_cook_id uuid references public.cooks (id) on delete restrict,
  ancestor_id uuid references public.ancestors (id) on delete restrict,
  -- 同時分享到動態（階段二才會有動態）
  shared_to_feed boolean not null default false,
  -- 做出來了：發佈的那一筆
  cooked_cook_id uuid references public.cooks (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create index wishes_user on public.wishes (user_id, created_at desc) where deleted_at is null;
create index wishes_deleted on public.wishes (user_id, deleted_at) where deleted_at is not null;
create index wishes_ancestor on public.wishes (ancestor_id) where ancestor_id is not null;
create index wishes_source_cook on public.wishes (source_cook_id) where source_cook_id is not null;
create index wishes_cooked_cook on public.wishes (cooked_cook_id) where cooked_cook_id is not null;

create function private.wishes_before_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.assert_text_limit('title', new.title);
  perform private.assert_text_limit('wish_note', new.note);
  return new;
end;
$$;

create trigger wishes_before_write before insert or update on public.wishes
  for each row execute function private.wishes_before_write();
create trigger set_timestamps before update on public.wishes
  for each row execute function private.set_timestamps();

---------------------------------------------------------------------------
-- 7. 整理過的差異（cook_diffs）：只由背景整理寫
---------------------------------------------------------------------------

create table public.cook_diffs (
  cook_id uuid primary key references public.cooks (id) on delete cascade,
  compared_to_cook_ids uuid[] not null default '{}',
  data jsonb not null check (extensions.jsonb_matches_schema(
    '{
      "type": "object",
      "required": ["schemaVersion", "changes"],
      "additionalProperties": false,
      "properties": {
        "schemaVersion": { "const": 1 },
        "changes": {
          "type": "array",
          "maxItems": 30,
          "items": {
            "type": "object",
            "required": ["op", "label"],
            "additionalProperties": false,
            "properties": {
              "op": { "enum": ["add", "remove", "replace", "more", "less", "technique", "equipment", "other"] },
              "ingredientId": { "type": "string", "minLength": 1, "maxLength": 80 },
              "replacesIngredientId": { "type": "string", "minLength": 1, "maxLength": 80 },
              "techniqueId": { "type": "string", "minLength": 1, "maxLength": 80 },
              "equipmentTypeId": { "type": "string", "minLength": 1, "maxLength": 80 },
              "label": { "type": "string", "minLength": 1, "maxLength": 30 }
            }
          }
        }
      }
    }',
    data
  )),
  ai_distance text check (ai_distance in ('same', 'tweak', 'major', 'remix')),
  model text not null check (btrim(model) <> ''),
  computed_at timestamptz not null default now(),
  -- 發佈後補寫文字、或比較的對象改變時標記，背景重新整理
  stale boolean not null default false
);

---------------------------------------------------------------------------
-- 8. 照片：擁有者改成 cook、avatar
---------------------------------------------------------------------------
-- 紀錄的照片：owner_id 是紀錄的 ID（不設外鍵，由觸發器檢查）；路徑是 users/{userId}/{照片ID}[_feed|_thumb].webp。
-- 照片資料列直接刪除（沒有軟刪除），檔案由維護工作清掉。

alter table public.photos
  drop constraint photos_owner_type_check,
  drop constraint photos_paths_match;

alter table public.photos
  add column caption text check (btrim(caption) <> ''),
  add constraint photos_owner_type_check check (owner_type in ('cook', 'avatar')),
  add constraint photos_sort_order_check check (sort_order >= 0),
  add constraint photos_caption_only_cook check (caption is null or owner_type = 'cook'),
  add constraint photos_paths_match check (
    case owner_type
      when 'avatar' then
        owner_id = user_id
        and storage_path = 'users/' || user_id || '/avatar/' || id || '.webp'
        and feed_path = storage_path
        and thumb_path = storage_path
      else
        storage_path = 'users/' || user_id || '/' || id || '.webp'
        and feed_path = 'users/' || user_id || '/' || id || '_feed.webp'
        and thumb_path = 'users/' || user_id || '/' || id || '_thumb.webp'
    end
  ),
  -- 順序不重複；換順序時在同一個交易裡先後改，所以到交易結束才檢查
  add constraint photos_order_unique unique (owner_type, owner_id, sort_order) deferrable initially deferred;

-- 一筆紀錄 1–10 張的上限在這裡擋（先鎖住那筆紀錄再數，同時送出也不會超過）；下限由 publish_cook 檢查
create or replace function private.photos_before_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_path text;
  v_cook_user uuid;
  v_max integer;
begin
  new.updated_at := now();
  perform private.assert_text_limit('photo_caption', new.caption);

  if tg_op = 'UPDATE' then
    new.created_at := old.created_at;
    -- 歸屬與檔案建立後不能改，只能改順序與標註
    if new.user_id <> old.user_id or new.owner_type <> old.owner_type or new.owner_id <> old.owner_id
       or new.storage_path <> old.storage_path or new.feed_path <> old.feed_path or new.thumb_path <> old.thumb_path then
      raise exception 'photo_immutable' using errcode = '23514';
    end if;
    return new;
  end if;

  if new.owner_type = 'cook' then
    select c.user_id into v_cook_user from public.cooks c where c.id = new.owner_id for update;
    if not found or v_cook_user is distinct from new.user_id then
      raise exception 'photo_owner_not_found' using errcode = '23503',
        hint = '紀錄不存在，或不是自己的';
    end if;
    select c.max_photos_per_cook into v_max from public.app_config c;
    if (select count(*) from public.photos p where p.owner_type = 'cook' and p.owner_id = new.owner_id) >= v_max then
      raise exception 'photo_limit_reached' using errcode = '23514',
        detail = format('limit %s', v_max);
    end if;
  end if;

  -- 上傳完成才建立資料列：檔案都要已經在 Storage 裡
  foreach v_path in array array[new.storage_path, new.feed_path, new.thumb_path] loop
    if not exists (select 1 from storage.objects o where o.bucket_id = 'photos' and o.name = v_path) then
      raise exception 'photo_file_missing: %', v_path using errcode = '23503';
    end if;
  end loop;
  return new;
end;
$$;

-- 紀錄真正刪除時，照片資料列一起刪（owner_id 沒有外鍵）；檔案由維護工作清掉
create function private.cooks_delete_photos()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.photos where owner_type = 'cook' and owner_id = old.id;
  return old;
end;
$$;

create trigger cooks_delete_photos after delete on public.cooks
  for each row execute function private.cooks_delete_photos();

---------------------------------------------------------------------------
-- 9. 權限的判斷函式（SECURITY DEFINER，避免政策互相遞迴）
---------------------------------------------------------------------------

-- 看不看得到一筆紀錄（含草稿、軟刪除、墓碑）。階段一只有作者本人；
-- 階段二加上：已發佈、friends、沒刪除、沒變墓碑、沒有互相封鎖，而且是作者或場地主人的好友、或場地主人本人。
-- 紀錄、照片、來源、差異、祖先與 Storage 都經這一個函式，所以到時候只改這裡。
create function private.can_view_cook(p_viewer uuid, p_cook_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_viewer is not null and exists (
    select 1 from public.cooks c where c.id = p_cook_id and c.user_id = p_viewer
  );
$$;

-- 看不看得到一個祖先：自己的紀錄或想做用到的、看得到的紀錄用到的。不開放列出全部
create function private.can_view_ancestor(p_ancestor_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.cook_sources s
    where s.ancestor_id = p_ancestor_id and private.can_view_cook((select auth.uid()), s.cook_id)
  ) or exists (
    select 1 from public.wishes w
    where w.ancestor_id = p_ancestor_id and w.user_id = (select auth.uid())
  );
$$;

revoke execute on function private.can_view_cook(uuid, uuid), private.can_view_ancestor(uuid) from public;
grant execute on function private.can_view_cook(uuid, uuid), private.can_view_ancestor(uuid) to authenticated;

---------------------------------------------------------------------------
-- 10. 照片的 Storage 規則
---------------------------------------------------------------------------
-- users/{userId}/ 本人可以上傳與讀；紀錄的照片另外開放給看得到那筆紀錄的人讀（由路徑裡的照片 ID 找到資料列再判斷）；
-- 大頭貼（avatar/）開放給看得到身分的人讀。路徑格式不對一律拒絕。
create or replace function private.can_access_photo_path(p_name text, p_write boolean)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uuid constant text := '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
  v_user text := split_part(p_name, '/', 2);
  v_is_avatar boolean := split_part(p_name, '/', 3) = 'avatar';
  v_file text := split_part(p_name, '/', 3);
begin
  if split_part(p_name, '/', 1) <> 'users' or v_user !~ ('^' || v_uuid || '$') then
    return false;
  end if;
  if v_is_avatar then
    -- users/{userId}/avatar/{照片ID}.webp：只有一個尺寸，沒有後綴
    if split_part(p_name, '/', 4) !~ ('^' || v_uuid || '\.webp$') or split_part(p_name, '/', 5) <> '' then
      return false;
    end if;
  elsif v_file !~ ('^' || v_uuid || '(_feed|_thumb)?\.webp$') or split_part(p_name, '/', 4) <> '' then
    return false;
  end if;
  if p_write then
    return private.is_active_user() and v_user::uuid = (select auth.uid());
  end if;
  return v_user::uuid = (select auth.uid())
    or (v_is_avatar and private.can_see_identity(v_user::uuid))
    or (not v_is_avatar and exists (
      select 1 from public.photos p
      where p.id = substring(v_file from '^' || v_uuid)::uuid
        and p.user_id = v_user::uuid
        and p.owner_type = 'cook'
        and private.can_view_cook((select auth.uid()), p.owner_id)
    ));
end;
$$;

---------------------------------------------------------------------------
-- 11. 權限（RLS）：App 只能讀；寫入全部經資料庫函式（wishes 的 note 例外）
---------------------------------------------------------------------------

alter table public.versions enable row level security;
alter table public.cooks enable row level security;
alter table public.cook_sources enable row level security;
alter table public.ancestors enable row level security;
alter table public.wishes enable row level security;
alter table public.cook_diffs enable row level security;

-- 雲端的 service_role 對資料表沒有預設權限；本機先收回，兩邊一樣。要讀的函式用 SECURITY DEFINER
revoke all on public.versions, public.cooks, public.cook_sources, public.ancestors, public.wishes, public.cook_diffs
  from anon, authenticated, service_role;
grant select on public.versions, public.cooks, public.cook_sources, public.ancestors, public.wishes, public.cook_diffs
  to authenticated;
grant update (note) on public.wishes to authenticated;

-- 版本：階段一只有本人
create policy "本人讀自己的版本" on public.versions for select to authenticated
  using (user_id = (select auth.uid()));

-- 紀錄：作者（含草稿、最近刪除）；階段二起看 can_view_cook
create policy "看得到的人讀紀錄" on public.cooks for select to authenticated
  using (private.can_view_cook((select auth.uid()), id));

create policy "看得到紀錄的人讀來源" on public.cook_sources for select to authenticated
  using (private.can_view_cook((select auth.uid()), cook_id));

create policy "看得到的人讀祖先" on public.ancestors for select to authenticated
  using (private.can_view_ancestor(id));

create policy "看得到紀錄的人讀差異" on public.cook_diffs for select to authenticated
  using (private.can_view_cook((select auth.uid()), cook_id));

-- 想做：本人（含最近刪除）；分享出去的給朋友在階段二加
create policy "本人讀自己的想做" on public.wishes for select to authenticated
  using (user_id = (select auth.uid()));
create policy "本人改想做的話" on public.wishes for update to authenticated
  using (user_id = (select auth.uid()) and deleted_at is null)
  with check (user_id = (select auth.uid()) and private.is_active_user());

-- 照片：紀錄的照片跟著紀錄；大頭貼的政策在 1-02 已建立
create policy "看得到紀錄的人讀照片" on public.photos for select to authenticated
  using (owner_type = 'cook' and private.can_view_cook((select auth.uid()), owner_id));
