-- 2-48 完成想做的慶祝與做菜的時刻（02 A〈發佈後的慶祝與做菜的時刻〉、16 publish_cook）
-- publish_cook 改回傳 jsonb：原本的紀錄欄位原樣展開，多一個 moment。
-- PostgREST 回給 App 的 JSON 形狀和以前相同，舊版 App 照常能用（多的鍵不讀）。

---------------------------------------------------------------------------
-- 1. 三種時刻要帶的資料。名字照 identity_level（匿名就是 null），照片只給看得到的紀錄
---------------------------------------------------------------------------
create function private.moment_cover(p_cook_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select ph.thumb_path from public.photos ph
  where ph.owner_type = 'cook' and ph.owner_id = p_cook_id
  order by ph.sort_order
  limit 1;
$$;

create function private.moment_name(p_viewer uuid, p_user uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select i.display_name from public.user_identities i
  where i.user_id = p_user and private.identity_level(p_viewer, p_user) <> 'anonymous';
$$;

-- 想做做到了。source：朋友分享的想做（我也想做收進來的）優先，其次是朋友的紀錄；看不到、認不得就沒有
create function private.wish_done_moment(p_user uuid, p_wish_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'kind', 'wish_done',
    'wish_created_at', w.created_at,
    'thumb_url', a.thumbnail_url,
    'thumb_path', private.moment_cover(sc.id),
    'source', case
      when sw.id is not null and private.moment_name(p_user, sw.user_id) is not null then
        jsonb_build_object('kind', 'wish', 'user_id', sw.user_id, 'name', private.moment_name(p_user, sw.user_id))
      when sc.user_id <> p_user and private.moment_name(p_user, sc.user_id) is not null then
        jsonb_build_object('kind', 'cook', 'user_id', sc.user_id, 'name', private.moment_name(p_user, sc.user_id), 'title', sc.title)
    end
  )
  from public.wishes w
  left join public.ancestors a on a.id = w.ancestor_id
  left join public.cooks sc on sc.id = w.source_cook_id and sc.deleted_at is null and private.can_view_cook(p_user, sc.id)
  left join public.wishes sw on sw.id = w.source_wish_id and sw.user_id <> p_user and sw.deleted_at is null
    and sw.shared_to_feed and private.can_view_post(p_user, sw.id)
  where w.id = p_wish_id;
$$;

create function private.first_continue_moment(p_user uuid, p_source_cook_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'kind', 'first_continue',
    'friend_id', c.user_id,
    'friend_name', private.moment_name(p_user, c.user_id),
    'thumb_path', private.moment_cover(c.id)
  )
  from public.cooks c
  where c.id = p_source_cook_id;
$$;

-- 這個版本已發佈、沒刪除的紀錄剛好 2 筆：帶另一筆（第一次）。不是就是 null
create function private.second_time_moment(p_cook_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'kind', 'second_time',
    'cooked_on', f.cooked_on,
    'thumb_path', private.moment_cover(f.id)
  )
  from public.cooks me
  join public.cooks f on f.version_id = me.version_id and f.id <> me.id and f.status = 'published' and f.deleted_at is null
  where me.id = p_cook_id
    and (select count(*) from public.cooks x
         where x.version_id = me.version_id and x.status = 'published' and x.deleted_at is null) = 2;
$$;

revoke execute on function
  private.moment_cover(uuid),
  private.moment_name(uuid, uuid),
  private.wish_done_moment(uuid, uuid),
  private.first_continue_moment(uuid, uuid),
  private.second_time_moment(uuid)
from public, anon, authenticated, service_role;

---------------------------------------------------------------------------
-- 2. publish_cook
---------------------------------------------------------------------------
drop function public.publish_cook(uuid, timestamptz);

create function public.publish_cook(
  p_id uuid,
  p_expected_updated_at timestamptz default null
)
returns jsonb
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
  v_wish public.wishes;
  v_wish_first boolean := false;
  v_first_continue boolean := false;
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
  v_first_continue := v_cont.id is not null and not exists (
    select 1 from public.cooks c
    join public.cook_sources s on s.cook_id = c.id and s.kind in ('continue', 'adopt')
    where c.user_id = v_user and c.id <> p_id and c.status = 'published' and c.deleted_at is null);

  update public.cooks c set status = 'published', published_at = now() where c.id = p_id;

  -- 請朋友來看：發佈時才通知（要在 status 改成已發佈、posts 建好之後）
  perform private.send_look_invites(p_id);

  if v_cook.wish_id is not null then
    update public.wishes w set cooked_cook_id = p_id
      where w.id = v_cook.wish_id and w.user_id = v_user and w.deleted_at is null;
  end if;

  perform private.enqueue_organize_cook(p_id, interval '0');

  -- 一次只播一種：想做做到了 ＞ 第一次接著朋友做 ＞ 同一道菜做第二次
  v_moment := case
    when v_wish_first then private.wish_done_moment(v_user, v_wish.id)
    when v_first_continue then private.first_continue_moment(v_user, v_cont.source_cook_id)
    else private.second_time_moment(p_id)
  end;

  select * into v_cook from public.cooks c where c.id = p_id;
  return to_jsonb(v_cook) || jsonb_build_object('moment', v_moment);
end;
$$;
revoke execute on function public.publish_cook(uuid, timestamptz) from public, anon, service_role;
grant execute on function public.publish_cook(uuid, timestamptz) to authenticated;
