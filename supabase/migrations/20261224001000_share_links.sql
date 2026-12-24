-- 2-140 公開分享頁：資料與權限（02 L〈公開分享頁〉、04 ADR-07、05 ShareLink、16 第三～六節）
-- 1. share_links：一筆紀錄最多一條有效的公開連結；作者只能讀自己的，寫入都走函式
-- 2. 紀錄改成只有自己、刪除時自動停止（觸發器）；復原或改回好友看得到不會自動重新公開
-- 3. 私有 bucket `share-previews`：作者只能上傳到自己的前綴，不能讀、不能覆寫、不能刪
-- 4. enable_public_share、stop_public_share、set_share_preview（作者）
-- 5. public_cook、public_cook_og（只有 service_role，給 share 函式）
-- 6. list_stale_share_previews（maintenance 清預覽圖用）
-- 只加資料表、觸發器、函式；不動現有資料。

---------------------------------------------------------------------------
-- 1. 資料表
---------------------------------------------------------------------------

create table public.share_links (
  id uuid primary key default private.uuid_v7() check (private.is_uuid_v7(id)),
  user_id uuid not null references auth.users (id) on delete cascade,
  cook_id uuid not null references public.cooks (id) on delete cascade,
  -- 公開網址用：128 bits 隨機，和紀錄 ID 無關
  token text not null unique
    default translate(rtrim(encode(extensions.gen_random_bytes(16), 'base64'), '='), '+/', '-_')
    check (token ~ '^[A-Za-z0-9_-]{22}$'),
  -- 預覽圖的檔名（share-previews 的 {user_id}/{og_image_id}.jpg）；空的用全站預設的分享圖
  og_image_id uuid check (private.is_uuid_v7(og_image_id)),
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index share_links_active on public.share_links (cook_id) where revoked_at is null;
create index share_links_cook on public.share_links (cook_id);
create index share_links_user on public.share_links (user_id);

create trigger set_timestamps before update on public.share_links
  for each row execute function private.set_timestamps();

alter table public.share_links enable row level security;
revoke all on public.share_links from public, anon, authenticated, service_role;
grant select on public.share_links to authenticated;
create policy "作者讀自己的公開連結" on public.share_links
  for select to authenticated
  using (user_id = (select auth.uid()));

---------------------------------------------------------------------------
-- 2. 自動停止
---------------------------------------------------------------------------

create function private.revoke_share_link()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.share_links s set revoked_at = now()
  where s.cook_id = new.id and s.revoked_at is null;
  return null;
end;
$$;
revoke execute on function private.revoke_share_link() from public, anon, authenticated, service_role;

create trigger cooks_revoke_share_link
  after update of status, visibility, deleted_at, purged_at on public.cooks
  for each row
  when (new.status <> 'published' or new.visibility <> 'friends' or new.deleted_at is not null or new.purged_at is not null)
  execute function private.revoke_share_link();

---------------------------------------------------------------------------
-- 3. 預覽圖的 Storage
---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('share-previews', 'share-previews', false, 1048576, array['image/jpeg'])
on conflict (id) do update set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- 路徑一定是 {自己}/{圖的 ID}.jpg
create function private.can_upload_share_preview(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_active_user()
    and p_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.jpg$'
    and split_part(p_name, '/', 1) = (select auth.uid())::text;
$$;
revoke execute on function private.can_upload_share_preview(text) from public, anon, service_role;
grant execute on function private.can_upload_share_preview(text) to authenticated;

-- 只有上傳：沒有讀、覆寫、刪除的政策
create policy "公開頁的預覽圖：只能上傳到自己的前綴" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'share-previews' and private.can_upload_share_preview(name));

---------------------------------------------------------------------------
-- 4. 公開、停止、換預覽圖
---------------------------------------------------------------------------

create function public.enable_public_share(p_cook_id uuid)
returns public.share_links
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
  v_cook public.cooks;
  v_link public.share_links;
begin
  -- 鎖住紀錄：同時按兩次只會有一條；同時改成只有自己時也不會留下有效的連結
  select * into v_cook from public.cooks c where c.id = p_cook_id and c.user_id = v_user for update;
  if not found then
    raise exception 'cook_not_found' using errcode = 'P0002';
  end if;
  if v_cook.status <> 'published' or v_cook.visibility <> 'friends'
     or v_cook.deleted_at is not null or v_cook.purged_at is not null then
    raise exception 'cook_not_shareable' using errcode = '23514';
  end if;

  select * into v_link from public.share_links s where s.cook_id = p_cook_id and s.revoked_at is null;
  if not found then
    insert into public.share_links (user_id, cook_id) values (v_user, p_cook_id) returning * into v_link;
  end if;
  return v_link;
end;
$$;

-- 沒有公開中的連結也算成功（重送、已經自動停止）
create function public.stop_public_share(p_cook_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
begin
  update public.share_links s set revoked_at = now()
  where s.cook_id = p_cook_id and s.user_id = v_user and s.revoked_at is null;
end;
$$;

create function public.set_share_preview(p_cook_id uuid, p_image_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
begin
  if not exists (
    select 1 from storage.objects o
    where o.bucket_id = 'share-previews' and o.name = format('%s/%s.jpg', v_user, p_image_id)
  ) then
    raise exception 'preview_missing' using errcode = '23514';
  end if;
  update public.share_links s set og_image_id = p_image_id
  where s.cook_id = p_cook_id and s.user_id = v_user and s.revoked_at is null;
  if not found then
    raise exception 'share_not_found' using errcode = 'P0002';
  end if;
end;
$$;

revoke execute on function public.enable_public_share(uuid) from public, anon, service_role;
revoke execute on function public.stop_public_share(uuid) from public, anon, service_role;
revoke execute on function public.set_share_preview(uuid, uuid) from public, anon, service_role;
grant execute on function public.enable_public_share(uuid) to authenticated;
grant execute on function public.stop_public_share(uuid) to authenticated;
grant execute on function public.set_share_preview(uuid, uuid) to authenticated;

---------------------------------------------------------------------------
-- 5. 公開頁讀的內容
---------------------------------------------------------------------------

-- 每次都重新檢查，不只靠觸發器：連結沒停止、紀錄還是好友看得到、作者啟用中。看不到就沒有列
create function private.public_share_cook(p_token text)
returns table (cook_id uuid, user_id uuid, og_image_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select c.id, c.user_id, s.og_image_id
  from public.share_links s
  join public.cooks c on c.id = s.cook_id and c.user_id = s.user_id
  join public.user_profiles up on up.user_id = c.user_id and up.status = 'active'
  where s.token = p_token
    and s.revoked_at is null
    and c.status = 'published'
    and c.visibility = 'friends'
    and c.deleted_at is null
    and c.purged_at is null;
$$;
revoke execute on function private.public_share_cook(text) from public, anon, authenticated, service_role;

-- 只列 02 L〈訪客看得到什麼〉的欄位，逐欄寫出來，不用 to_jsonb(整列)：表之後加欄位不會跟著公開。
-- 照片與大頭貼給的是路徑，share 函式簽成網址後才往外送。看不到時回 null
create function public.public_cook(p_token text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'title', c.title,
    'subtitle', c.subtitle,
    'cooked_on', c.cooked_on,
    'body', c.body,
    'author_name', i.display_name,
    'author_avatar_path', (
      select p.thumb_path from public.photos p
      where p.owner_type = 'avatar' and p.user_id = x.user_id
      limit 1
    ),
    'photos', coalesce((
      select jsonb_agg(jsonb_build_object('path', p.feed_path, 'width', p.width, 'height', p.height) order by p.sort_order, p.id)
      from public.photos p
      where p.owner_type = 'cook' and p.owner_id = c.id
    ), '[]'::jsonb),
    'references', coalesce((
      select jsonb_agg(jsonb_build_object(
        'url', a.url, 'kind', a.kind, 'title', a.title, 'thumbnail_url', a.thumbnail_url,
        'site_name', a.site_name, 'domain', a.domain, 'embeddable', a.embeddable
      ) order by s.created_at, s.id)
      from public.cook_sources s
      join public.ancestors a on a.id = s.ancestor_id
      where s.cook_id = c.id and s.kind = 'ancestor'
    ), '[]'::jsonb),
    -- 接著朋友的紀錄做的：只說「有」。接著自己之前的不算；來源的作者刪了帳號（空的）仍然是朋友的
    'continues_friend', exists (
      select 1 from public.cook_sources s
      join public.cooks o on o.id = s.source_cook_id
      where s.cook_id = c.id and s.kind in ('continue', 'adopt') and o.user_id is distinct from c.user_id
    ),
    -- 數字和作者在 App 裡看到的一樣：和作者有封鎖關係的不算
    'reactor_count', (
      select count(distinct r.user_id)::int from public.reactions r
      where r.post_id = c.id and not private.is_blocked(c.user_id, r.user_id)
    ),
    'comment_count', (
      select count(*)::int from public.comments m
      where m.post_id = c.id and m.deleted_at is null and not private.is_blocked(c.user_id, m.user_id)
    )
  )
  from private.public_share_cook(p_token) x
  join public.cooks c on c.id = x.cook_id
  join public.user_identities i on i.user_id = x.user_id;
$$;

-- 預覽卡片用：標題與說明的文字由 share 函式組。看不到時回 null
create function public.public_cook_og(p_token text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'title', c.title,
    'subtitle', c.subtitle,
    'body', c.body,
    'author_name', i.display_name,
    'image_id', x.og_image_id,
    'image_path', x.user_id::text || '/' || x.og_image_id::text || '.jpg'
  )
  from private.public_share_cook(p_token) x
  join public.cooks c on c.id = x.cook_id
  join public.user_identities i on i.user_id = x.user_id;
$$;

revoke execute on function public.public_cook(text) from public, anon, authenticated;
revoke execute on function public.public_cook_og(text) from public, anon, authenticated;
grant execute on function public.public_cook(text) to service_role;
grant execute on function public.public_cook_og(text) to service_role;

---------------------------------------------------------------------------
-- 6. 預覽圖的清理
---------------------------------------------------------------------------

-- 該刪的：公開中的連結沒在用的圖（換掉的、停止公開的、帳號刪除的、傳了沒用的）。
-- 上傳到記下 ID 之間有空窗，24 小時內的不動
create function public.list_stale_share_previews(p_limit integer default 100)
returns setof text
language sql
stable
security definer
set search_path = ''
as $$
  select o.name from storage.objects o
  where o.bucket_id = 'share-previews'
    and o.created_at < now() - interval '24 hours'
    and not exists (
      select 1 from public.share_links s
      where s.revoked_at is null and s.og_image_id is not null
        and o.name = s.user_id::text || '/' || s.og_image_id::text || '.jpg'
    )
  order by o.name
  limit least(greatest(coalesce(p_limit, 100), 1), 1000);
$$;
revoke execute on function public.list_stale_share_previews(integer) from public, anon, authenticated;
grant execute on function public.list_stale_share_previews(integer) to service_role;
