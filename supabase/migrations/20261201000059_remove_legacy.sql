-- 清掉舊方向的後端（18 的 1-02）：食材、廚具、購物清單、廚房與成員、食譜與收藏、點子與對話、
-- 口味與飲食限制、食材正規化，以及只有它們用到的字典表。資料跟著資料表一起刪除。
-- 保留：帳號（auth.users、user_profiles、user_identities、user_settings、entitlements、analytics_identities）、
-- 邀請與重設密碼、管理後台與操作紀錄、系統設定、大頭貼、AI 用量保護、背景任務佇列、產品事件與錯誤紀錄。

---------------------------------------------------------------------------
-- 1. 時區從廚房搬到個人設定（廚房拿掉之前）
---------------------------------------------------------------------------

alter table public.user_settings add column timezone text not null default 'Asia/Taipei';

-- 舊的檢查：目前廚房不合格時會擋下任何修改，先拿掉
drop trigger check_current_kitchen on public.user_settings;

update public.user_settings s
  set timezone = k.timezone
  from public.kitchens k
  where k.id = coalesce(
    s.current_kitchen_id,
    (select m.kitchen_id from public.kitchen_members m
       where m.user_id = s.user_id and m.left_at is null
       order by m.joined_at, m.kitchen_id limit 1)
  );

create function private.user_settings_before_write()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if not exists (select 1 from pg_catalog.pg_timezone_names where name = new.timezone) then
    raise exception 'invalid_timezone: %', new.timezone using errcode = '22023';
  end if;
  return new;
end;
$$;

create trigger check_timezone before insert or update of timezone on public.user_settings
  for each row execute function private.user_settings_before_write();

grant update (timezone) on public.user_settings to authenticated;

---------------------------------------------------------------------------
-- 2. 保留的資料表上，和舊功能有關的東西
---------------------------------------------------------------------------

-- 照片：只剩大頭貼（一筆紀錄的照片在 1-07 加）
do $$
declare
  v_policy text;
begin
  for v_policy in select policyname from pg_policies where schemaname = 'public' and tablename = 'photos' loop
    execute format('drop policy %I on public.photos', v_policy);
  end loop;
end;
$$;

delete from public.photos where owner_type <> 'avatar';

drop index public.photos_one_per_equipment, public.photos_one_cover;

alter table public.photos
  drop constraint photos_owner_type_check,
  drop constraint photos_check,
  drop constraint photos_check1,
  drop constraint photos_check2,
  drop constraint photos_check3,
  drop constraint photos_step_has_recipe,
  drop constraint photos_cover_only_recipe,
  drop constraint photos_paths_match;

alter table public.photos
  drop column kitchen_id,
  drop column recipe_id,
  drop column cook_note_id,
  drop column is_cover,
  drop column created_by,
  alter column user_id set not null,
  add constraint photos_owner_type_check check (owner_type in ('avatar')),
  add constraint photos_paths_match check (
    owner_id = user_id
    and storage_path = 'users/' || user_id || '/avatar/' || id || '.webp'
    and feed_path = storage_path
    and thumb_path = storage_path
  );

-- App 不能直接寫照片資料列，一律經資料庫函式（set_avatar）
revoke insert, update, delete on public.photos from authenticated;

create policy "看得到身分的人可以讀頭像" on public.photos for select to authenticated
  using (private.can_see_identity(user_id));

create or replace function private.photos_before_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_path text;
begin
  new.updated_at := now();
  if tg_op = 'UPDATE' then
    new.created_at := old.created_at;
    return new;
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

-- 誰看得到某個人的暱稱與大頭貼：目前只有本人，好友的規則在 2-01 加
create or replace function private.can_see_identity(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_user_id = (select auth.uid());
$$;

-- Storage：users/{userId}/ 本人可以讀寫；avatar/ 另外開放給看得到身分的人讀。其他路徑一律拒絕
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
begin
  if split_part(p_name, '/', 1) <> 'users' or v_user !~ ('^' || v_uuid || '$') then
    return false;
  end if;
  if v_is_avatar then
    -- users/{userId}/avatar/{照片ID}.webp：只有一個尺寸，沒有後綴
    if split_part(p_name, '/', 4) !~ ('^' || v_uuid || '\.webp$') or split_part(p_name, '/', 5) <> '' then
      return false;
    end if;
  elsif split_part(p_name, '/', 3) !~ ('^' || v_uuid || '(_feed|_thumb)?\.webp$') or split_part(p_name, '/', 4) <> '' then
    return false;
  end if;
  if p_write then
    return private.is_active_user() and v_user::uuid = (select auth.uid());
  end if;
  return v_user::uuid = (select auth.uid()) or (v_is_avatar and private.can_see_identity(v_user::uuid));
end;
$$;

-- 個人設定：拿掉大廚造型、目前廚房、人數、提醒等舊欄位
alter table public.user_settings
  drop column chef_persona,
  drop column current_kitchen_id,
  drop column household_size,
  drop column expiring_alert,
  drop column alert_time,
  drop column weekend_inspiration,
  drop column sound,
  drop column haptics,
  drop column running_low_to_shopping,
  drop column social_notify,
  drop column last_survey_shown_at;

-- 邀請：沒有廚房邀請了
alter table public.invites
  drop constraint invites_check,
  drop constraint invites_type_check;
alter table public.invites
  drop column kitchen_id,
  drop column type;

-- 系統設定：拿掉舊的上限
alter table public.app_config
  drop column photo_limits,
  drop column max_steps,
  drop column inspiration_egg_per_week;

-- 背景任務：舊的任務整批清掉，種類改成新的清單（organize_cook 在 1-13 接上）
delete from public.background_jobs;
alter table public.background_jobs
  drop constraint background_jobs_kind_check,
  add constraint background_jobs_kind_check
    check (kind in ('organize_cook', 'compare_versions', 'storage_cleanup', 'push'));

alter publication supabase_realtime drop table public.photos;

---------------------------------------------------------------------------
-- 3. 舊的資料庫函式（很多回傳舊資料表的資料列，要比資料表先拿掉）
---------------------------------------------------------------------------

drop function
  public.add_pantry_items,
  public.add_shopping_items,
  public.ai_chat_append,
  public.ai_chat_get,
  public.ai_egg_save,
  public.ai_egg_state,
  public.ai_expand_get,
  public.ai_expand_save,
  public.ai_home_cache_save,
  public.ai_home_context,
  public.apply_pantry_changes,
  public.backfill_recipe_ingredients,
  public.bookmark_ai_idea,
  public.bookmark_recipe,
  public.chef_note_context,
  public.clear_my_ingredient_mapping,
  public.complete_normalization_jobs,
  public.complete_post_publish,
  public.delete_recipe,
  public.post_publish_context,
  public.publish_recipe,
  public.record_bookmark_cooked,
  public.remove_pantry_item,
  public.restore_pantry_item,
  public.restore_pantry_items,
  public.restore_recipe,
  public.restore_recipe_revision,
  public.save_chef_note,
  public.save_recipe,
  public.search_my_recipes,
  public.set_current_kitchen,
  public.set_my_ingredient_mapping,
  public.stock_shopping_items,
  public.taste_profile_save,
  public.taste_recorded_recipes,
  public.unbookmark_recipe;

-- 參數是食譜資料列型別
drop function private.write_recipe_revision;

---------------------------------------------------------------------------
-- 4. 舊的資料表（資料一起刪除；上面的觸發器、政策、Realtime 跟著拿掉）
---------------------------------------------------------------------------

drop table
  public.ai_suggestion_cache,
  public.chef_conversations,
  public.taste_profile_snapshots,
  public.preference_profiles,
  public.dietary_profiles,
  public.bookmarks,
  public.recipe_revisions,
  public.recipe_private,
  public.shopping_items,
  public.pantry_items,
  public.recipes,
  public.kitchen_equipment,
  public.kitchen_join_codes,
  public.kitchen_members,
  public.notification_digests,
  public.notifications,
  public.ingredient_mappings,
  public.user_ingredient_mappings,
  public.kitchens,
  public.dict_allergens,
  public.dict_dietary_restrictions,
  public.dict_preference_dimensions,
  public.dict_quiz_items,
  public.dict_regions;

alter table public.dict_ingredients drop column allergen_ids;
alter table public.dict_techniques drop column safety_rule_id;

-- 資料表的檢查、政策與觸發器用到的輔助函式，資料表拿掉之後才刪得掉
drop function
  private.add_idea_feedback,
  private.apply_ingredient_mapping,
  private.bookmarks_before_write,
  private.can_read_dietary,
  private.can_view_recipe,
  private.check_current_kitchen,
  private.check_kitchen,
  private.check_kitchen_has_admin,
  private.check_member_limits,
  private.clean_recipe_ingredients,
  private.dietary_clears_ai_cache,
  private.dietary_profiles_before_write,
  private.difficulty_overall,
  private.enqueue_normalization,
  private.enqueue_post_publish,
  private.equipment_delete_photos,
  private.global_ingredient_mapping,
  private.is_dimension_key,
  private.is_friend,
  private.is_kitchen_admin,
  private.is_kitchen_member,
  private.is_quiz_item_id,
  private.is_recipe_ai_tags,
  private.is_recipe_cook_notes,
  private.is_recipe_difficulty,
  private.is_recipe_diners,
  private.is_recipe_ingredients,
  private.is_recipe_source,
  private.is_recipe_steps,
  private.is_region_code,
  private.is_unit_code,
  private.keep_author_difficulty,
  private.kitchen_equipment_before_write,
  private.live_ingredient_id,
  private.normalize_term,
  private.pantry_before_write,
  private.pantry_sync_shopping,
  private.preference_profiles_before_write,
  private.purge_deleted_kitchens,
  private.purge_deleted_recipes,
  private.purge_old_chat_conversations,
  private.purge_removed_pantry_items,
  private.recipe_delete_photos,
  private.recipe_ingredient_ids,
  private.recipe_item_matches,
  private.recipe_step_equipment_ids,
  private.recipe_step_techniques,
  private.recipes_post_publish,
  private.shares_kitchen,
  private.shopping_before_write,
  private.taste_mark_stale,
  private.taste_stale_kitchen,
  private.taste_stale_user,
  private.user_ingredient_mapping;

---------------------------------------------------------------------------
-- 5. 註冊與邀請：不再建立廚房、不收地區、沒有邀請類型
---------------------------------------------------------------------------

drop function public.setup_new_user(uuid, text, boolean, text, text, text);
drop function public.complete_google_signup(text, text, text);
drop function public.complete_invite_signup(uuid, uuid, text, text, text);
drop function private.accept_invite(uuid, uuid, text, text, text, text);
drop function private.init_first_admin(text, text);
drop function public.create_invite(uuid, text, text, text, text, uuid, boolean, uuid);

-- 註冊時建立的資料（16 第八節）；重複呼叫不會多建一份
create function public.setup_new_user(
  p_user_id uuid,
  p_display_name text default '我',
  p_timezone text default 'Asia/Taipei'
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.user_profiles (user_id) values (p_user_id) on conflict do nothing;
  insert into public.user_identities (user_id, display_name)
    values (p_user_id, coalesce(nullif(btrim(p_display_name), ''), '我'))
    on conflict do nothing;
  insert into public.user_settings (user_id, timezone) values (p_user_id, p_timezone) on conflict do nothing;
  insert into public.entitlements (user_id) values (p_user_id) on conflict do nothing;
  insert into public.analytics_identities (user_id) values (p_user_id) on conflict do nothing;
end;
$$;

revoke execute on function public.setup_new_user(uuid, text, text) from public, anon, authenticated;
grant execute on function public.setup_new_user(uuid, text, text) to service_role;

create function private.accept_invite(
  p_invite_id uuid,
  p_user_id uuid,
  p_via text,
  p_display_name text,
  p_timezone text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_plan text;
begin
  update public.invites
    set status = 'accepted', accepted_at = now(), accepted_user_id = p_user_id, accepted_via = p_via,
        code_hash = null, code_expires_at = null
    where id = p_invite_id and status = 'pending' and expires_at > now()
    returning plan into v_plan;
  if not found then
    raise exception 'invite_not_usable' using errcode = 'P0001';
  end if;

  perform public.setup_new_user(p_user_id, p_display_name, p_timezone);
  update public.user_profiles set invite_id = p_invite_id where user_id = p_user_id;
  update public.entitlements set plan = v_plan where user_id = p_user_id;
end;
$$;

revoke execute on function private.accept_invite(uuid, uuid, text, text, text) from public, anon, authenticated, service_role;

create function public.complete_invite_signup(
  p_invite_id uuid,
  p_user_id uuid,
  p_display_name text default '我',
  p_timezone text default 'Asia/Taipei'
)
returns void
language sql
security definer
set search_path = ''
as $$
  select private.accept_invite(p_invite_id, p_user_id, 'password', p_display_name, p_timezone);
$$;

revoke execute on function public.complete_invite_signup(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.complete_invite_signup(uuid, uuid, text, text) to service_role;

create function public.complete_google_signup(
  p_display_name text default '我',
  p_timezone text default 'Asia/Taipei'
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_user auth.users;
  v_invite_id uuid;
begin
  if v_uid is null then
    raise exception 'unauthenticated' using errcode = '42501';
  end if;

  -- 已經註冊完成：重複呼叫不做事
  if exists (select 1 from public.user_profiles p where p.user_id = v_uid) then
    return;
  end if;

  select * into v_user from auth.users u where u.id = v_uid;
  if not found
     or coalesce(v_user.raw_app_meta_data -> 'providers', '[]'::jsonb) ? 'google' is not true
     or v_user.email_confirmed_at is null then
    raise exception 'not_google_user' using errcode = '42501';
  end if;

  select i.id into v_invite_id
    from public.invites i
    where i.email = lower(btrim(v_user.email)) and i.status = 'pending' and i.expires_at > now()
    for update;
  if not found then
    raise exception 'invite_not_usable' using errcode = 'P0001';
  end if;

  perform private.accept_invite(v_invite_id, v_uid, 'google', p_display_name, p_timezone);
end;
$$;

revoke execute on function public.complete_google_signup(text, text) from public, anon;
grant execute on function public.complete_google_signup(text, text) to authenticated, service_role;

-- 第一個帳號（16 第八節）：只有資料庫擁有者能執行
create function private.init_first_admin(p_email text, p_display_name text default '我')
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_user_id uuid;
begin
  select id into v_user_id from auth.users where lower(email) = lower(btrim(p_email));
  if v_user_id is null then
    raise exception 'user_not_found: 先在 Authentication → Users 建立這個帳號' using errcode = 'P0002';
  end if;

  perform public.setup_new_user(v_user_id, p_display_name);
  update public.user_profiles set role = 'system_admin' where user_id = v_user_id;
  return v_user_id;
end;
$$;

revoke execute on function private.init_first_admin(text, text) from public, anon, authenticated, service_role;

create function public.create_invite(
  p_id uuid,
  p_email text,
  p_note text default null,
  p_plan text default 'free',
  p_befriend_inviter boolean default true,
  p_invited_by uuid default null
)
returns table (invite_id uuid, token text, expires_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_caller uuid := (select auth.uid());
  v_email text := lower(btrim(p_email));
  v_max integer;
  v_token text;
  v_expires timestamptz;
begin
  if v_caller is not null and not private.is_system_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_plan not in ('free', 'plus') or v_email is null or v_email !~ '^[^@\s]+@[^@\s]+$' then
    raise exception 'invalid_invite_input' using errcode = '22023';
  end if;

  -- 同一個 email 還沒過期的待接受邀請：先撤銷再重發太容易誤傷，直接擋下，要重發請先撤銷
  if exists (
    select 1 from public.invites i
    where i.email = v_email and i.status = 'pending' and i.expires_at > now()
  ) then
    raise exception 'invite_pending_exists' using errcode = '23505';
  end if;
  -- 過期的待接受邀請改成已撤銷，讓出「同一個 email 一筆待接受」的位置
  update public.invites i set status = 'revoked'
    where i.email = v_email and i.status = 'pending' and i.expires_at <= now();

  -- 已經是使用者的 email 不能再邀請
  if exists (select 1 from auth.users u where lower(u.email) = v_email) then
    raise exception 'already_registered' using errcode = '23505';
  end if;

  -- 人數上限：已註冊的人加上還沒過期的待接受邀請
  select c.max_users into v_max from public.app_config c;
  if (select count(*) from public.user_profiles)
     + (select count(*) from public.invites i where i.status = 'pending' and i.expires_at > now()) >= v_max then
    raise exception 'invite_capacity' using errcode = '53400';
  end if;

  v_token := translate(rtrim(encode(extensions.gen_random_bytes(32), 'base64'), '='), '+/', '-_');
  v_expires := now() + interval '14 days';

  insert into public.invites (id, email, note, plan, token_hash, invited_by, befriend_inviter, expires_at)
    values (
      p_id, v_email, nullif(btrim(p_note), ''), p_plan,
      encode(extensions.digest(v_token, 'sha256'), 'hex'),
      coalesce(v_caller, p_invited_by), p_befriend_inviter, v_expires
    );

  return query select p_id, v_token, v_expires;
end;
$$;

revoke execute on function public.create_invite(uuid, text, text, text, boolean, uuid) from public, anon;
grant execute on function public.create_invite(uuid, text, text, text, boolean, uuid) to authenticated, service_role;

create or replace function public.admin_create_invite(
  p_admin uuid,
  p_id uuid,
  p_email text,
  p_note text default null,
  p_plan text default 'free',
  p_befriend_inviter boolean default true
)
returns table (invite_id uuid, token text, expires_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row record;
begin
  perform private.assert_admin(p_admin);
  select * into v_row from public.create_invite(p_id, p_email, p_note, p_plan, p_befriend_inviter, p_admin);
  perform private.audit_admin(p_admin, 'invite.send', 'invite', p_id::text,
    jsonb_build_object('plan', p_plan, 'befriend_inviter', p_befriend_inviter));
  return query select v_row.invite_id, v_row.token, v_row.expires_at;
end;
$$;

create or replace function public.set_invite_code(p_invite_id uuid, p_code_hash text)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_expires timestamptz := now() + interval '1 hour';
begin
  update public.invites
    set code_hash = p_code_hash, code_expires_at = v_expires
    where id = p_invite_id and status = 'pending' and expires_at > now();
  if not found then
    raise exception 'invite_not_usable' using errcode = 'P0001';
  end if;
  return v_expires;
end;
$$;

create or replace function public.redeem_invite_code(p_source_hash text, p_code_hash text)
returns table (result text, invite_id uuid, email text, locked_until timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_attempt public.invite_code_attempts;
  v_invite_id uuid;
  v_email text;
  v_count integer;
begin
  insert into public.invite_code_attempts (source_hash) values (p_source_hash) on conflict do nothing;
  select * into v_attempt from public.invite_code_attempts a where a.source_hash = p_source_hash for update;

  if v_attempt.locked_until is not null and v_attempt.locked_until > now() then
    return query select 'locked'::text, null::uuid, null::text, v_attempt.locked_until;
    return;
  end if;

  select i.id, i.email into v_invite_id, v_email
    from public.invites i
    where i.code_hash = p_code_hash and i.code_expires_at > now()
      and i.status = 'pending' and i.expires_at > now();
  if found then
    return query select 'ok'::text, v_invite_id, v_email, null::timestamptz;
    return;
  end if;

  -- 上一輪的失敗超過 15 分鐘就重新計
  v_count := case
    when v_attempt.last_failed_at is null or v_attempt.last_failed_at < now() - interval '15 minutes' then 1
    else v_attempt.failed_count + 1
  end;
  update public.invite_code_attempts a
    set failed_count = v_count,
        last_failed_at = now(),
        locked_until = case when v_count >= 5 then now() + interval '15 minutes' end
    where a.source_hash = p_source_hash
    returning a.locked_until into v_attempt.locked_until;
  return query select
    case when v_attempt.locked_until is not null then 'locked' else 'invalid' end,
    null::uuid, null::text, v_attempt.locked_until;
end;
$$;

create or replace function public.hook_before_user_created(event jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_provider text := event #>> '{user,app_metadata,provider}';
  v_email text := lower(btrim(event #>> '{user,email}'));
begin
  if v_provider = 'email' then
    if event #>> '{user,app_metadata,invite_signup}' = 'true' then
      return '{}'::jsonb;
    end if;
    return jsonb_build_object('error', jsonb_build_object('http_code', 403, 'message', 'signup_requires_invite'));
  end if;

  if v_email is not null and v_email <> '' and exists (
    select 1 from public.invites i
    where i.email = v_email and i.status = 'pending' and i.expires_at > now()
  ) then
    return '{}'::jsonb;
  end if;
  return jsonb_build_object('error', jsonb_build_object('http_code', 403, 'message', 'invite_required'));
end;
$$;

---------------------------------------------------------------------------
-- 6. 每日維護、產品事件名稱、字典匯入
---------------------------------------------------------------------------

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
  foreach v_step in array array['purge_old_error_logs', 'purge_old_ai_usage'] loop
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

-- 和 packages/core 的白名單一致（有測試比對）
create or replace function private.product_event_names()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['app.open', 'screen.view', 'onboarding.step', 'error']
$$;

-- p_data 的格式和字典檔相同（camelCase）：
--   { "version": "…", "ingredients": [...], "techniques": [...], "equipmentTypes": [...], "baseDishes": [...] }
-- 規則：已經在資料庫裡的 ID 不能從字典檔消失（要淘汰就標 deprecated）；參照到的 ID 都要存在。
create or replace function private.import_dictionaries(p_data jsonb)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_missing text;
begin
  if coalesce(p_data ->> 'version', '') = '' then
    raise exception 'dictionary_version_missing' using errcode = '22023';
  end if;

  -- ID 不能消失
  select string_agg(id, ', ') into v_missing
  from (
    select id from public.dict_ingredients
      where id not in (select x ->> 'id' from jsonb_array_elements(coalesce(p_data -> 'ingredients', '[]')) x)
    union all
    select id from public.dict_techniques
      where id not in (select x ->> 'id' from jsonb_array_elements(coalesce(p_data -> 'techniques', '[]')) x)
    union all
    select id from public.dict_equipment_types
      where id not in (select x ->> 'id' from jsonb_array_elements(coalesce(p_data -> 'equipmentTypes', '[]')) x)
    union all
    select id from public.dict_base_dishes
      where id not in (select x ->> 'id' from jsonb_array_elements(coalesce(p_data -> 'baseDishes', '[]')) x)
  ) gone;
  if v_missing is not null then
    raise exception 'dictionary_id_removed: %', v_missing using errcode = '23503',
      hint = '字典 ID 不能刪除，請改標 deprecated';
  end if;

  set constraints all deferred;

  insert into public.dict_ingredients as t (
    id, name, aliases, family, traits, category, default_storage, is_perishable,
    density_g_per_ml, season_months, flavor_tags, deprecated, replaced_by
  )
  select
    x ->> 'id',
    x -> 'name',
    coalesce(x -> 'aliases', '{"zh-TW": []}'),
    x ->> 'family',
    coalesce(array(select jsonb_array_elements_text(x -> 'traits')), '{}'),
    x ->> 'category',
    x ->> 'defaultStorage',
    (x ->> 'isPerishable')::boolean,
    (x ->> 'densityGPerMl')::numeric,
    coalesce(x -> 'seasonMonths', '{}'),
    coalesce(array(select jsonb_array_elements_text(x -> 'flavorTags')), '{}'),
    coalesce((x ->> 'deprecated')::boolean, false),
    x ->> 'replacedBy'
  from jsonb_array_elements(coalesce(p_data -> 'ingredients', '[]')) x
  on conflict (id) do update set
    name = excluded.name, aliases = excluded.aliases, family = excluded.family, traits = excluded.traits,
    category = excluded.category, default_storage = excluded.default_storage,
    is_perishable = excluded.is_perishable,
    density_g_per_ml = excluded.density_g_per_ml, season_months = excluded.season_months,
    flavor_tags = excluded.flavor_tags,
    deprecated = excluded.deprecated, replaced_by = excluded.replaced_by;

  insert into public.dict_techniques as t (id, name, technique_group, deprecated, replaced_by)
  select
    x ->> 'id',
    x -> 'name',
    x ->> 'group',
    coalesce((x ->> 'deprecated')::boolean, false),
    x ->> 'replacedBy'
  from jsonb_array_elements(coalesce(p_data -> 'techniques', '[]')) x
  on conflict (id) do update set
    name = excluded.name, technique_group = excluded.technique_group,
    deprecated = excluded.deprecated, replaced_by = excluded.replaced_by;

  insert into public.dict_equipment_types as t (
    id, name, aliases, regions, category, techniques, optional_techniques, requires_heat_source,
    is_heat_source, assists, onboarding, dishwasher_safe, icon_key, deprecated, replaced_by
  )
  select
    x ->> 'id',
    x -> 'name',
    coalesce(x -> 'aliases', '{"zh-TW": []}'),
    coalesce(array(select jsonb_array_elements_text(x -> 'regions')), '{}'),
    x ->> 'category',
    coalesce(array(select jsonb_array_elements_text(x -> 'techniques')), '{}'),
    coalesce(array(select jsonb_array_elements_text(x -> 'optionalTechniques')), '{}'),
    (x ->> 'requiresHeatSource')::boolean,
    (x ->> 'isHeatSource')::boolean,
    coalesce(array(select jsonb_array_elements_text(x -> 'assists')), '{}'),
    x -> 'onboarding',
    x ->> 'dishwasherSafe',
    x ->> 'iconKey',
    coalesce((x ->> 'deprecated')::boolean, false),
    x ->> 'replacedBy'
  from jsonb_array_elements(coalesce(p_data -> 'equipmentTypes', '[]')) x
  on conflict (id) do update set
    name = excluded.name, aliases = excluded.aliases, regions = excluded.regions, category = excluded.category,
    techniques = excluded.techniques, optional_techniques = excluded.optional_techniques,
    requires_heat_source = excluded.requires_heat_source, is_heat_source = excluded.is_heat_source,
    assists = excluded.assists, onboarding = excluded.onboarding, dishwasher_safe = excluded.dishwasher_safe,
    icon_key = excluded.icon_key, deprecated = excluded.deprecated, replaced_by = excluded.replaced_by;

  -- 難易度只存五個面向（字典檔 failureRisk → failure_risk）
  insert into public.dict_base_dishes as t (
    id, name, regions, cuisine_keys, ingredient_ids, techniques, equipment_type_ids, difficulty, deprecated, replaced_by
  )
  select
    x ->> 'id',
    x -> 'name',
    coalesce(array(select jsonb_array_elements_text(x -> 'regions')), '{}'),
    coalesce(array(select jsonb_array_elements_text(x -> 'cuisineKeys')), '{}'),
    coalesce(array(select jsonb_array_elements_text(x -> 'ingredientIds')), '{}'),
    coalesce(array(select jsonb_array_elements_text(x -> 'techniques')), '{}'),
    coalesce(array(select jsonb_array_elements_text(x -> 'equipmentTypeIds')), '{}'),
    jsonb_build_object(
      'ingredients', x #> '{difficulty,ingredients}',
      'equipment', x #> '{difficulty,equipment}',
      'time', x #> '{difficulty,time}',
      'technique', x #> '{difficulty,technique}',
      'failure_risk', x #> '{difficulty,failureRisk}'
    ),
    coalesce((x ->> 'deprecated')::boolean, false),
    x ->> 'replacedBy'
  from jsonb_array_elements(coalesce(p_data -> 'baseDishes', '[]')) x
  on conflict (id) do update set
    name = excluded.name, regions = excluded.regions, cuisine_keys = excluded.cuisine_keys,
    ingredient_ids = excluded.ingredient_ids, techniques = excluded.techniques,
    equipment_type_ids = excluded.equipment_type_ids, difficulty = excluded.difficulty,
    deprecated = excluded.deprecated, replaced_by = excluded.replaced_by;

  -- 陣列裡的參照（外鍵做不到的部分）
  select string_agg(distinct a, ', ') into v_missing
  from public.dict_equipment_types e, unnest(e.techniques || e.optional_techniques || e.assists) a
  where a not in (select id from public.dict_techniques);
  if v_missing is not null then
    raise exception 'unknown_technique: %', v_missing using errcode = '23503';
  end if;

  select string_agg(distinct a, ', ') into v_missing
  from public.dict_base_dishes b, unnest(b.ingredient_ids) a
  where a not in (select id from public.dict_ingredients);
  if v_missing is not null then
    raise exception 'unknown_ingredient: %', v_missing using errcode = '23503';
  end if;

  select string_agg(distinct a, ', ') into v_missing
  from public.dict_base_dishes b, unnest(b.techniques) a
  where a not in (select id from public.dict_techniques);
  if v_missing is not null then
    raise exception 'unknown_technique: %', v_missing using errcode = '23503';
  end if;

  select string_agg(distinct a, ', ') into v_missing
  from public.dict_base_dishes b, unnest(b.equipment_type_ids) a
  where a not in (select id from public.dict_equipment_types);
  if v_missing is not null then
    raise exception 'unknown_equipment: %', v_missing using errcode = '23503';
  end if;

  set constraints all immediate;

  insert into public.dict_version (id, version) values (true, p_data ->> 'version')
  on conflict (id) do update set version = excluded.version, imported_at = now();

  return p_data ->> 'version';
end;
$$;
