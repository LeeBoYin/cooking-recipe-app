-- 2-114 草稿的照片存 3200px（04 ADR-06 第 6 點、05 Photo、16 publish_cook／update_cook）
-- 草稿的原圖長邊最多 3200px；發佈與儲存時輸出縮成 1600px。已發佈的紀錄長邊不能超過 1600px：
-- 還沒套用的照片（edit 不是空的、比例不符）再加上「長邊超過 1600px」，publish_cook 與 update_cook 都回 photo_edits_pending。
-- 舊版 App 發佈新草稿（有 3200px 的照片）會得到 photo_edits_pending，和舊版打開選過比例的草稿一樣：
-- 交易整個復原、草稿原封不動，換新版就能發佈。save_cook 不擋（寬高上限本來就是 4000）。
-- 只改函式的判斷、不動欄位與現有資料；舊草稿的 1600px 照片照常能發佈。

create or replace function private.cook_photos_pending(p_cook_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.photos p
    join public.cooks c on c.id = p.owner_id
    where p.owner_type = 'cook' and p.owner_id = p_cook_id
      and (
        p.edit is not null
        or greatest(p.width, p.height) > 1600
        or (
          c.photo_ratio is not null
          and abs((p.width::numeric / p.height) / (case c.photo_ratio when 'tall' then 0.8 when 'square' then 1.0 else 4.0 / 3 end) - 1) > 0.02
        )
      )
  )
$$;
revoke execute on function private.cook_photos_pending(uuid) from public, anon, authenticated, service_role;
