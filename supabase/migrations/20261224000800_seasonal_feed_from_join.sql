-- 動態裡的時節卡從加入的那個月開始放（02 G〈時節卡〉）：以前的從內頁的上個月、所有月份看。
-- 只改動態要放哪些；誰看得到（can_view_post）、內頁與所有月份不變。
create or replace function private.feed_candidates(p_user uuid, p_before_published_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id uuid DEFAULT NULL::uuid) RETURNS TABLE(id uuid, kind text, author_id uuid, published_at timestamp with time zone, dish_id text)
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  with unmuted as materialized (
    select f.friend_id
    from private.friend_ids(p_user) f(friend_id)
    where not exists (
      select 1 from public.friend_preferences fp
      where fp.user_id = p_user and fp.friend_id = f.friend_id and fp.mute_feed
    )
  ),
  muted as materialized (
    select fp.friend_id from public.friend_preferences fp where fp.user_id = p_user and fp.mute_feed
  )
  select p.id, p.kind, p.author_id, p.published_at, p.dish_id
  from public.posts p
  where p.deleted_at is null
    and (p_before_published_at is null or (p.published_at, p.id) < (p_before_published_at, p_before_id))
    and (
      (p.author_id = p_user and (p.kind = 'cook' or p.visibility = 'friends'))
      or (
        p.visibility = 'friends'
        and p.author_id is distinct from p_user
        and not exists (select 1 from muted m where m.friend_id = p.author_id)
        -- 歡迎卡片：按過「不認識」的人，他的歡迎卡片不出現在我的動態
        and not (p.kind = 'member_joined' and exists (
          select 1 from public.friend_suggestion_dismissals d
          where d.user_id = p_user and d.dismissed_user_id = p.author_id
        ))
        and (
          p.author_id in (select friend_id from unmuted)
          or p.venue_user_id in (select friend_id from unmuted)
          or p.venue_user_id = p_user
        )
      )
      -- 時節卡：從加入的那個月（台灣時間）開始放
      or (p.kind = 'seasonal' and p.published_at >= (
        select date_trunc('month', u.created_at at time zone 'Asia/Taipei') at time zone 'Asia/Taipei'
        from public.user_profiles u where u.user_id = p_user
      ))
    )
$$;
