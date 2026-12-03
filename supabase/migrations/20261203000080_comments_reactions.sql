-- 2-06 留言與反應
-- 1. add_comment、delete_comment、toggle_reaction（App 只能讀，寫入都經函式）
-- 2. 留言通知（comment、comment_reply）：依 notification_merge_minutes 合併進還沒讀的同一則
-- 3. post_social：一批動態的反應、留言數與最新一則留言（照呼叫的人的可見範圍與封鎖）
-- 4. 產品事件白名單：social.reaction、social.comment、social.comment_deleted

---------------------------------------------------------------------------
-- 1. 通知：合併或新增（只由函式呼叫）
---------------------------------------------------------------------------

-- 同一個人、同一則動態、同一種通知，在合併時間內且還沒讀的併成一則；演員最多留最近 3 位
create function private.notify_merge(p_user uuid, p_type text, p_post_id uuid, p_actor uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_minutes integer;
  v_id uuid;
  v_actors uuid[];
  v_count integer;
begin
  select c.notification_merge_minutes into v_minutes from public.app_config c;
  select n.id, n.actor_ids, n.actor_count into v_id, v_actors, v_count
  from public.notifications n
  where n.user_id = p_user and n.type = p_type and n.post_id = p_post_id
    and n.read_at is null
    and n.updated_at > now() - make_interval(mins => coalesce(v_minutes, 10))
  order by n.updated_at desc
  limit 1
  for update;

  if found then
    update public.notifications n set
      actor_ids = case
        when p_actor = any (v_actors) then v_actors
        else (array[p_actor] || v_actors)[1:3]
      end,
      actor_count = case when p_actor = any (v_actors) then v_count else v_count + 1 end,
      item_count = n.item_count + 1,
      updated_at = now()
    where n.id = v_id;
  else
    insert into public.notifications (user_id, type, actor_ids, actor_count, item_count, post_id)
    values (p_user, p_type, array[p_actor], 1, 1, p_post_id);
  end if;
end;
$$;
revoke execute on function private.notify_merge(uuid, text, uuid, uuid) from public, anon, authenticated, service_role;

---------------------------------------------------------------------------
-- 2. add_comment
---------------------------------------------------------------------------

create function public.add_comment(
  p_id uuid,
  p_post_id uuid,
  p_text text,
  p_parent_id uuid default null
)
returns public.comments
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
  v_row public.comments;
  v_post public.posts;
  v_parent public.comments;
  v_target uuid;
  v_type text;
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

  -- 通知：回覆通知被回覆的人，留言通知動態的作者；自己不通知自己、對方看不到這則動態或互相封鎖的不通知
  if p_parent_id is not null then
    v_target := v_parent.user_id;
    v_type := 'comment_reply';
  else
    v_target := v_post.author_id;
    v_type := 'comment';
  end if;
  if v_target is not null
     and v_target <> v_user
     and not private.is_blocked(v_user, v_target)
     and private.can_view_post(v_target, p_post_id) then
    perform private.notify_merge(v_target, v_type, p_post_id, v_user);
  end if;
  return v_row;
end;
$$;

---------------------------------------------------------------------------
-- 3. delete_comment：留言的人、動態的作者（軟刪除）
---------------------------------------------------------------------------

create function public.delete_comment(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
  v_row public.comments;
  v_author uuid;
begin
  select * into v_row from public.comments c where c.id = p_id for update;
  if not found or not private.can_view_post(v_user, v_row.post_id) then
    raise exception 'comment_not_found' using errcode = 'P0002';
  end if;
  select p.author_id into v_author from public.posts p where p.id = v_row.post_id;
  if v_row.user_id is distinct from v_user and v_author is distinct from v_user then
    raise exception 'comment_forbidden' using errcode = '42501';
  end if;
  if v_row.deleted_at is not null then
    return;
  end if;
  update public.comments c set
    deleted_at = now(),
    deleted_by = case when v_row.user_id = v_user then 'commenter' else 'post_author' end
  where c.id = p_id;
end;
$$;

---------------------------------------------------------------------------
-- 4. toggle_reaction：按或取消，每人每種最多一個；回傳按完之後是不是按著
---------------------------------------------------------------------------

create function public.toggle_reaction(p_post_id uuid, p_kind text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
  v_deleted integer;
begin
  if not private.can_view_post(v_user, p_post_id)
     or not exists (select 1 from public.posts p where p.id = p_post_id and p.deleted_at is null) then
    raise exception 'post_not_found' using errcode = 'P0002';
  end if;
  delete from public.reactions r where r.user_id = v_user and r.post_id = p_post_id and r.kind = p_kind;
  get diagnostics v_deleted = row_count;
  if v_deleted > 0 then
    return false;
  end if;
  -- kind 不在 24 種裡面時由資料表的檢查擋下（23514）
  insert into public.reactions (user_id, post_id, kind) values (v_user, p_post_id, p_kind);
  return true;
end;
$$;

---------------------------------------------------------------------------
-- 5. post_social：一批動態的反應、留言數、最新一則留言
--    用呼叫的人的權限執行（security invoker），所以看不到的動態、封鎖的人的留言與反應自然不會算進去
---------------------------------------------------------------------------

create function public.post_social(p_post_ids uuid[])
returns table (
  post_id uuid,
  reactions jsonb,
  comment_count integer,
  latest_comment jsonb
)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    pid,
    coalesce((
      select jsonb_agg(
        jsonb_build_object('kind', x.kind, 'count', x.n, 'mine', x.mine)
        order by x.n desc, x.first_at
      )
      from (
        select r.kind, count(*)::int as n, bool_or(r.user_id = (select auth.uid())) as mine, min(r.created_at) as first_at
        from public.reactions r
        where r.post_id = pid
        group by r.kind
      ) x
    ), '[]'::jsonb),
    (select count(*)::int from public.comments c where c.post_id = pid),
    (
      select jsonb_build_object('id', c.id, 'user_id', c.user_id, 'text', c.text, 'created_at', c.created_at)
      from public.comments c
      where c.post_id = pid
      order by c.created_at desc, c.id desc
      limit 1
    )
  from unnest(p_post_ids[1:50]) as pid;
$$;

revoke execute on function
  public.add_comment(uuid, uuid, text, uuid),
  public.delete_comment(uuid),
  public.toggle_reaction(uuid, text),
  public.post_social(uuid[])
  from public, anon, service_role;
grant execute on function
  public.add_comment(uuid, uuid, text, uuid),
  public.delete_comment(uuid),
  public.toggle_reaction(uuid, text),
  public.post_social(uuid[])
  to authenticated;

---------------------------------------------------------------------------
-- 6. 產品事件白名單：加上 social.reaction、social.comment、social.comment_deleted
---------------------------------------------------------------------------

create or replace function private.product_event_names()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['app.open', 'screen.view', 'cook.start', 'cook.photos_picked', 'cook.publish', 'cook.abandon', 'cook.draft_saved', 'cook.draft_published', 'cook.edited', 'cook.starred', 'cook.deleted', 'cook.restored', 'version.branched', 'link.pasted', 'share_in.received', 'wish.add', 'wish.cooked', 'wish.deleted', 'friend.added', 'friend.muted', 'friend.removed', 'friend.blocked', 'friend.suggestion_dismissed', 'welcome.hidden', 'social.reaction', 'social.comment', 'social.comment_deleted', 'feed.end_reached', 'feed.new_loaded', 'onboarding.step', 'settings.changed', 'error']
$$;
