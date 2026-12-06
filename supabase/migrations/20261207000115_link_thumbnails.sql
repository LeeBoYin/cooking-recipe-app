-- 祖先卡片的縮圖副本（02 D「抓卡片的層次」、16 第六節）
-- 縮圖網址會過期的平台（Facebook、Instagram 等 CDN 的簽章網址），link 函式抓到卡片時存一份到這裡，
-- ancestors.thumbnail_url 改存這裡的公開網址。縮圖本來就是公開網頁上的預覽圖，所以 bucket 公開讀取；
-- 沒有給 App 任何寫入的 policy：只有 link 函式（service_role）寫得進來。

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('link-thumbnails', 'link-thumbnails', true, 512000, array['image/jpeg', 'image/png', 'image/webp', 'image/gif'])
on conflict (id) do update set
  public = true,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;
