-- 動態最上面的近況卡片（2-55；02 G〈近況卡片〉）。
-- 沒看過的朋友紀錄夠多時，回作者與照片；「看到哪裡」記在 user_settings.feed_recap_seen_at，App 不能直接改。
-- 只加欄位與函式，前一版 App 不受影響；欄位空著代表還沒記過，第一次呼叫只記下時間、不出現。

alter table public.user_settings add column feed_recap_seen_at timestamptz;

-- 打開動態時呼叫。沒有卡片回 null；有卡片回
-- {authors: [{id, name}]（最新的在前）, cooks: [{cook_id, author_id, author_name, title, photos}]（新的在前）}
-- 不管有沒有出現，都記下「看到這裡」。
create function public.feed_recap()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  -- 沒看過的朋友紀錄至少幾則才出現
  c_min_unseen constant integer := 6;
  -- 卡片上最多放幾張照片（一則紀錄一張）
  c_max_photos constant integer := 6;
  v_user uuid := private.require_active_user();
  v_seen timestamptz;
  v_result jsonb;
begin
  -- 鎖住這一列：兩個裝置同時打開動態時只出現在一邊
  select s.feed_recap_seen_at into v_seen from public.user_settings s where s.user_id = v_user for update;
  insert into public.user_settings (user_id, feed_recap_seen_at) values (v_user, now())
    on conflict (user_id) do update set feed_recap_seen_at = excluded.feed_recap_seen_at;
  if v_seen is null then
    return null;
  end if;

  -- 範圍和動態（feed_page）一樣：沒有「不看動態」的好友發的、我看得到的紀錄
  with friends as materialized (
    select f.friend_id
    from private.friend_ids(v_user) f(friend_id)
    where not exists (
      select 1 from public.friend_preferences fp
      where fp.user_id = v_user and fp.friend_id = f.friend_id and fp.mute_feed
    )
  ),
  unseen as materialized (
    select p.id, p.author_id, p.published_at
    from public.posts p
    where p.kind = 'cook' and p.visibility = 'friends' and p.deleted_at is null
      and p.published_at > v_seen
      and p.author_id in (select fr.friend_id from friends fr)
      and private.can_view_post(v_user, p.id)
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

revoke execute on function public.feed_recap() from public, anon, service_role;
grant execute on function public.feed_recap() to authenticated;

-- 產品事件白名單補 feed_recap.shown、feed_recap.opened（和 packages/core 一致，有測試比對）
create or replace function private.product_event_names()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['app.open', 'screen.view', 'cook.start', 'cook.photos_picked', 'cook.publish', 'cook.abandon', 'cook.draft_saved', 'cook.draft_published', 'cook.edited', 'cook.starred', 'cook.deleted', 'cook.restored', 'version.branched', 'link.pasted', 'share_in.received', 'wish.add', 'wish.cooked', 'wish.marked_done', 'wish.deleted', 'wish_collection.created', 'wish_collection.deleted', 'wish_collection.items_changed', 'friend.added', 'friend.muted', 'friend.removed', 'friend.blocked', 'friend.suggestion_dismissed', 'welcome.hidden', 'invite.created', 'invite.shared', 'invite_card.shown', 'invite_card.closed', 'social.reaction', 'social.comment', 'social.comment_deleted', 'social.reactors_opened', 'social.comment_reaction', 'notification.opened', 'push.ask', 'push.permission', 'push.toggled', 'feed.end_reached', 'feed.new_loaded', 'feed_recap.shown', 'feed_recap.opened', 'onboarding.step', 'footprint.shared', 'cook_card.shared', 'feedback.sent', 'settings.changed', 'error']
$$;
