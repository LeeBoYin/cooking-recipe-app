-- 2-124 回覆的通知也給參與那一串的人（02 K、05 Notification、16 add_comment）
-- 新的通知類型 thread_reply：別人也回覆了我回覆過的那一串。動態的作者也收得到別人之間的回覆（沿用 comment）。
-- App 與推播在 2-123 先認得這個類型。開關跟著「留言與回覆」，不加新的設定欄位：舊版 App 存的設定照樣算數。

alter table public.notifications drop constraint notifications_type_check;
alter table public.notifications add constraint notifications_type_check check (type in ('wish_your_cook', 'continued_your_cook', 'comment', 'comment_reply', 'thread_reply', 'reaction', 'comment_reaction', 'invitee_joined', 'friend_request', 'try_later_your_cook', 'adopted_your_cook', 'look_invite', 'feedback_reply', 'system_alert'));

create or replace function private.notify_enabled(p_user uuid, p_type text) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select coalesce((
    select case
      when p_type = 'comment_reaction' then coalesce(s.notify ->> 'comment_reaction', s.notify ->> 'comment')
      when p_type = 'thread_reply' then coalesce(s.notify ->> 'comment_reply', s.notify ->> 'comment')
      else s.notify ->> p_type
    end::boolean
    from public.user_settings s where s.user_id = p_user
  ), true);
$$;

create or replace function public.add_comment(p_id uuid, p_post_id uuid, p_text text, p_parent_id uuid DEFAULT NULL::uuid) RETURNS public.comments
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_user uuid := private.require_active_user();
  v_row public.comments;
  v_post public.posts;
  v_parent public.comments;
  r record;
begin
  -- 重送：ID 已經是自己的留言就直接回傳
  select * into v_row from public.comments c where c.id = p_id;
  if found then
    if v_row.user_id is distinct from v_user or v_row.post_id <> p_post_id then
      raise exception 'comment_exists' using errcode = '23505';
    end if;
    return v_row;
  end if;

  if not private.can_view_post(v_user, p_post_id) then
    raise exception 'post_not_found' using errcode = 'P0002';
  end if;
  select * into v_post from public.posts p where p.id = p_post_id and p.deleted_at is null;
  if not found then
    raise exception 'post_not_found' using errcode = 'P0002';
  end if;

  if p_parent_id is not null then
    -- 回覆只能一層、在同一則、上層還在（觸發器再檢查一次）
    select * into v_parent from public.comments c
      where c.id = p_parent_id and c.post_id = p_post_id and c.parent_comment_id is null and c.deleted_at is null;
    if not found then
      raise exception 'comment_reply_invalid' using errcode = '23514';
    end if;
  end if;

  insert into public.comments (id, post_id, user_id, parent_comment_id, text)
  values (p_id, p_post_id, v_user, p_parent_id, btrim(p_text))
  returning * into v_row;

  -- 通知：留言通知動態的作者（comment）。回覆通知三種人，每人最多一則，照這個順序取第一個：
  -- 被回覆的人（comment_reply）、回覆過同一串的人（thread_reply；回覆都刪掉的不算）、動態的作者（comment）。
  -- 自己不通知自己、對方看不到這則動態或互相封鎖的不通知；和開這一串的人互相封鎖的，也不通知他「這一串有新回覆」。
  -- 依收件人排序：同時有兩則回覆時，更新通知的順序一樣，不會互相卡住
  for r in
    select distinct on (x.user_id) x.user_id, x.type
    from (
      select v_parent.user_id, 'comment_reply'::text as type, 1 as priority where p_parent_id is not null
      union all
      select c.user_id, 'thread_reply', 2
      from public.comments c
      where p_parent_id is not null and c.parent_comment_id = p_parent_id and c.deleted_at is null
        and (v_parent.user_id is null or not private.is_blocked(c.user_id, v_parent.user_id))
      union all
      select v_post.author_id, 'comment', 3
    ) x
    where x.user_id is not null and x.user_id <> v_user
    order by x.user_id, x.priority
  loop
    if not private.is_blocked(v_user, r.user_id) and private.can_view_post(r.user_id, p_post_id) then
      perform private.notify_merge(r.user_id, r.type, p_post_id, v_user);
    end if;
  end loop;
  return v_row;
end;
$$;
