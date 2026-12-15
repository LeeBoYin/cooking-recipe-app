-- 近況卡片改成「先讀、畫出來才記看過」（2-75）。
-- 原本的 feed_recap 每次呼叫就鎖住設定列、寫入看到這裡，動態得等它回來；而且卡片晚到時還沒畫出來就算看過了。
-- 新增兩個函式，前一版 App 仍呼叫 feed_recap（原樣保留，之後的版本再拿掉）：
--   feed_recap_peek()        只讀：回卡片要放的資料，不動「看到這裡」
--   mark_feed_recap_seen()   App 確定卡片（或沒有卡片的結果）已經畫出來之後才呼叫，記下「看到這裡」

-- 卡片要放什麼：範圍和動態（feed_page）一樣，沒有「不看動態」、沒有封鎖的好友發的、我看得到的朋友紀錄。
-- 好友與封鎖在作者這一層一次判斷，不再對每一則紀錄呼叫 can_view_post（可見範圍和 can_view_cook 對好友的紀錄一致：
-- 已發佈、場地是好友、沒刪除、沒被清除、不是封鎖的人）。
create function private.feed_recap_data(p_user uuid, p_seen timestamptz)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  -- 沒看過的朋友紀錄至少幾則才出現
  c_min_unseen constant integer := 6;
  -- 卡片上最多放幾張照片（一則紀錄一張）
  c_max_photos constant integer := 6;
  v_result jsonb;
begin
  if p_seen is null then
    return null;
  end if;

  with friends as materialized (
    select f.friend_id
    from private.friend_ids(p_user) f(friend_id)
    where not private.is_blocked(p_user, f.friend_id)
      and not exists (
        select 1 from public.friend_preferences fp
        where fp.user_id = p_user and fp.friend_id = f.friend_id and fp.mute_feed
      )
  ),
  unseen as materialized (
    select p.id, p.author_id, p.published_at
    from public.posts p
    join public.cooks c on c.id = p.id
    where p.kind = 'cook' and p.visibility = 'friends' and p.deleted_at is null
      and p.published_at > p_seen
      and p.author_id in (select fr.friend_id from friends fr)
      and c.status = 'published' and c.visibility = 'friends'
      and c.deleted_at is null and c.purged_at is null
  ),
  authors as (
    select u.author_id, i.display_name, max(u.published_at) as latest
    from unseen u
    join public.user_identities i on i.user_id = u.author_id
    group by u.author_id, i.display_name
  ),
  top as (
    select u.id, u.author_id, u.published_at
    from unseen u
    order by u.published_at desc, u.id desc
    limit c_max_photos
  )
  select jsonb_build_object(
    'authors', (select jsonb_agg(jsonb_build_object('id', a.author_id, 'name', a.display_name) order by a.latest desc, a.author_id) from authors a),
    'cooks', (
      select jsonb_agg(jsonb_build_object(
          'cook_id', t.id,
          'author_id', t.author_id,
          'author_name', i.display_name,
          'title', c.title,
          'photos', coalesce((
            select jsonb_agg(jsonb_build_object('thumb_path', ph.thumb_path, 'feed_path', ph.feed_path, 'width', ph.width, 'height', ph.height) order by ph.sort_order)
            from public.photos ph where ph.owner_type = 'cook' and ph.owner_id = t.id
          ), '[]'::jsonb)
        ) order by t.published_at desc, t.id desc)
      from top t
      join public.cooks c on c.id = t.id
      join public.user_identities i on i.user_id = t.author_id
    )
  )
  into v_result
  where (select count(*) from unseen) >= c_min_unseen;

  return v_result;
end;
$$;

revoke execute on function private.feed_recap_data(uuid, timestamptz) from public, anon, authenticated, service_role;

-- 動態出來之前呼叫，只讀。沒有卡片回 null；有卡片回
-- {authors: [{id, name}]（最新的在前）, cooks: [{cook_id, author_id, author_name, title, photos}]（新的在前）}
-- 「看到這裡」還沒記過（新使用者）也回 null，由 App 在動態畫出來之後呼叫 mark_feed_recap_seen 記下第一次
create function public.feed_recap_peek()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
begin
  return private.feed_recap_data(
    v_user,
    (select s.feed_recap_seen_at from public.user_settings s where s.user_id = v_user)
  );
end;
$$;

revoke execute on function public.feed_recap_peek() from public, anon, service_role;
grant execute on function public.feed_recap_peek() to authenticated;

-- 卡片（或「沒有卡片」的結果）已經畫在動態上之後呼叫：記下「看到這裡」。只能記自己的；沒有設定列就補一列
create function public.mark_feed_recap_seen()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
begin
  insert into public.user_settings (user_id, feed_recap_seen_at) values (v_user, now())
    on conflict (user_id) do update set feed_recap_seen_at = excluded.feed_recap_seen_at;
end;
$$;

revoke execute on function public.mark_feed_recap_seen() from public, anon, service_role;
grant execute on function public.mark_feed_recap_seen() to authenticated;
