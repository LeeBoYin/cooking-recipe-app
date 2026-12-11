-- 邀請頁（Landing Page）的邀請者精簡預覽（02 M、12）。
-- 只授權給 service_role（由 accept-invite Edge Function 在驗證 token 後呼叫）。
-- 隱私底線：
-- 1. 邀請必須是待接受且未過期，邀請者帳號啟用中；否則回空值。
-- 2. 只回邀請者本人的暱稱、大頭貼路徑，以及（當 befriend_inviter = true 時）最多 4 筆已發佈、未刪除、
--    對好友可見（visibility = 'friends'）且有代表照的紀錄：菜名、副標題、日期、照片路徑。
-- 3. 完全不含 private 紀錄、草稿、留言、反應或任何其他朋友的身分；舊函式 invite_inviter_name 保留相容。

create function public.invite_preview(p_invite_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'inviter_name', idn.display_name,
    'inviter_avatar_path', (
      select ph.thumb_path
      from public.photos ph
      where ph.owner_type = 'avatar' and ph.user_id = i.invited_by
      limit 1
    ),
    'cooks', case when i.befriend_inviter then coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', x.id,
          'title', x.title,
          'subtitle', x.subtitle,
          'cooked_on', x.cooked_on,
          'feed_path', x.feed_path,
          'thumb_path', x.thumb_path
        )
        order by x.cooked_on desc, x.published_at desc, x.id desc
      )
      from (
        select c.id, c.title, c.subtitle, c.cooked_on, c.published_at, ph.feed_path, ph.thumb_path
        from public.cooks c
        join lateral (
          select p.feed_path, p.thumb_path
          from public.photos p
          where p.owner_type = 'cook' and p.owner_id = c.id
          order by p.sort_order
          limit 1
        ) ph on true
        where c.user_id = i.invited_by
          and c.status = 'published'
          and c.visibility = 'friends'
          and c.deleted_at is null
          and c.purged_at is null
        order by c.cooked_on desc, c.published_at desc, c.id desc
        limit 4
      ) x
    ), '[]'::jsonb) else '[]'::jsonb end
  )
  from public.invites i
  join public.user_profiles up on up.user_id = i.invited_by and up.status = 'active'
  join public.user_identities idn on idn.user_id = i.invited_by
  where i.id = p_invite_id
    and i.status = 'pending'
    and i.expires_at > now();
$$;

revoke execute on function public.invite_preview(uuid) from public, anon, authenticated;
grant execute on function public.invite_preview(uuid) to service_role;
