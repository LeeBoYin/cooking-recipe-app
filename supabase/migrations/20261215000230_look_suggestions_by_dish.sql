-- 2-59 請朋友來看：列出也想做這道菜的朋友（02 K〈請朋友來看〉、16）
-- look_invite_suggestions 加 p_cook_id（這篇草稿）：推薦不再要求先掛著自己的想做，
-- 改成看「這篇是哪一道菜、參考了哪些網址」：朋友分享到動態、還沒做過的想做，同一道菜或同一個網址就列「也想做」；
-- 已經做過這道的朋友（呼叫者看得到的已發佈紀錄裡有同一道菜或同一個網址）不列。
-- 舊版 App 只傳 p_wish_id，照常能用（兩個參數都有預設值）。不動資料表。

drop function public.look_invite_suggestions(uuid);

create function public.look_invite_suggestions(p_wish_id uuid default null, p_cook_id uuid default null)
returns table (friend_id uuid, reason text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
  v_cook public.cooks;
  v_ver public.versions;
  v_wish public.wishes;
  v_dish text;
  v_ancestors uuid[] := '{}';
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

  if v_cook.id is not null then
    -- 這篇的一道菜：和發佈時算 dish_id 的順序一樣（版本已有、另開的版本跟著原版、新的版本比菜名）
    select * into v_ver from public.versions v where v.id = v_cook.version_id;
    v_dish := v_ver.dish_id;
    if v_dish is null and v_ver.branched_from_version_id is not null then
      select b.dish_id into v_dish from public.versions b where b.id = v_ver.branched_from_version_id;
    elsif v_dish is null then
      v_dish := coalesce(private.match_dish(v_cook.title), private.match_dish_suffix(v_cook.title));
    end if;
    v_ancestors := array(
      select s.ancestor_id from public.cook_sources s where s.cook_id = v_cook.id and s.ancestor_id is not null
    );
  end if;
  if v_wish.id is not null then
    v_dish := coalesce(v_dish, v_wish.dish_id);
    if v_wish.ancestor_id is not null and not (v_wish.ancestor_id = any(v_ancestors)) then
      v_ancestors := v_ancestors || v_wish.ancestor_id;
    end if;
  end if;

  return query
  with source as (
    select sw.user_id as id
    from public.wishes sw
    where v_wish.source_wish_id is not null and sw.id = v_wish.source_wish_id
      and sw.deleted_at is null and sw.shared_to_feed
      and private.is_friend(v_user, sw.user_id) and private.can_view_post(v_user, sw.id)
  ),
  -- 已經做過這道的朋友（以呼叫者看得到的紀錄為準）
  done as (
    select distinct ck.user_id as id
    from public.cooks ck
    join public.versions vv on vv.id = ck.version_id
    where ck.user_id <> v_user and ck.status = 'published' and ck.deleted_at is null and ck.purged_at is null
      and (
        (v_dish is not null and vv.dish_id = v_dish)
        or exists (select 1 from public.cook_sources s where s.cook_id = ck.id and s.ancestor_id = any(v_ancestors))
      )
      and private.is_friend(v_user, ck.user_id) and private.can_view_cook(v_user, ck.id)
  ),
  also as (
    -- 同一則想做（掛著的想做）也想做的朋友
    select r.user_id as id
    from private.wish_companion_rows(v_user, array[v_wish.id]) r
    where v_wish.id is not null and r.kind = 'also' and r.user_id is not null and private.is_friend(v_user, r.user_id)
    union
    -- 同一道菜或同一個網址、分享到動態、還沒做過的想做
    select w.user_id
    from public.wishes w
    where w.user_id <> v_user and w.deleted_at is null and w.shared_to_feed and w.done_at is null
      and not exists (
        select 1 from public.cooks ck
        where ck.id = w.cooked_cook_id and ck.status = 'published' and ck.deleted_at is null and ck.purged_at is null
      )
      and (
        (v_dish is not null and w.dish_id = v_dish)
        or (w.ancestor_id is not null and w.ancestor_id = any(v_ancestors))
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
revoke execute on function public.look_invite_suggestions(uuid, uuid) from public, anon, service_role;
grant execute on function public.look_invite_suggestions(uuid, uuid) to authenticated;
