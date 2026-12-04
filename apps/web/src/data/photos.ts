// 照片（photos 表＋私有 bucket）。權限由資料庫的 RLS 與 Storage 規則判斷，這裡只負責讀寫。
import { supabase } from './supabase.ts';
import type { Row } from './types.ts';

export type Photo = Row<'photos'>;

const BUCKET = 'photos';

// 個人的照片：users/{userId}/{photoId}.webp
export function userPhotoPaths(userId: string, id: string) {
  const base = `users/${userId}/${id}`;
  return { storage: `${base}.webp`, feed: `${base}_feed.webp`, thumb: `${base}_thumb.webp` };
}

// 大頭貼：users/{userId}/avatar/{photoId}.webp，只有 400px 一個檔，三個路徑欄位都指向它
export function avatarPath(userId: string, id: string) {
  return `users/${userId}/avatar/${id}.webp`;
}

// 某人的大頭貼（看得到的人由 RLS 判斷；沒有時是 null）
export async function getAvatar(userId: string): Promise<Photo | null> {
  const { data, error } = await supabase()
    .from('photos')
    .select('*')
    .eq('owner_type', 'avatar')
    .eq('user_id', userId)
    .maybeSingle();
  if (error) throw error;
  return data;
}

// 換大頭貼：400px 的檔案傳完才建立資料列（set_avatar 同一個交易刪掉舊的）；
// 舊檔交給每週的孤兒照片檔掃描。重試同一個 id 是安全的（檔案覆寫、資料列重建）
export async function replaceAvatar(userId: string, id: string, blob: Blob): Promise<void> {
  await uploadFile(avatarPath(userId, id), blob);
  const { error } = await supabase().rpc('set_avatar', { p_photo_id: id });
  if (error) throw error;
}

export async function removeFiles(paths: string[]): Promise<void> {
  if (paths.length === 0) return;
  await supabase().storage.from(BUCKET).remove(paths);
}

export async function uploadFile(path: string, blob: Blob): Promise<void> {
  const { error } = await supabase()
    .storage.from(BUCKET)
    .upload(path, blob, { contentType: 'image/webp', upsert: true, cacheControl: '31536000' });
  if (error) throw error;
}

// 簽名網址：到期時間對齊「後天凌晨」（當地時間），同一天內不重新簽，瀏覽器的快取才用得上。
// 這個快取只在這次開啟 App 期間有效。
const urlCache = new Map<string, { url: string; expiresAt: number }>();

function expiryAfterTomorrow(now = new Date()): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 2);
}

// 已經簽好、還能用的網址（同步讀，不發請求）：畫面第一格就有網址，瀏覽器的圖片快取才接得上
export function peekPhotoUrls(paths: string[]): Record<string, string> {
  const now = Date.now();
  const out: Record<string, string> = {};
  for (const p of paths) {
    const hit = urlCache.get(p);
    if (hit && hit.expiresAt - now > 3_600_000) out[p] = hit.url;
  }
  return out;
}

export async function signPhotoUrls(paths: string[]): Promise<Record<string, string>> {
  const now = Date.now();
  const out: Record<string, string> = {};
  const missing: string[] = [];
  for (const p of paths) {
    const hit = urlCache.get(p);
    if (hit && hit.expiresAt - now > 3_600_000) out[p] = hit.url;
    else missing.push(p);
  }
  if (missing.length > 0) {
    const expires = expiryAfterTomorrow();
    const seconds = Math.floor((expires.getTime() - now) / 1000);
    const { data, error } = await supabase().storage.from(BUCKET).createSignedUrls(missing, seconds);
    if (error) throw error;
    for (const item of data) {
      if (item.path && item.signedUrl) {
        urlCache.set(item.path, { url: item.signedUrl, expiresAt: expires.getTime() });
        out[item.path] = item.signedUrl;
      }
    }
  }
  return out;
}

// 紀錄的一張照片：三個尺寸的檔案都傳完，才能放進 save_cook 的 p_photos（資料庫會檢查檔案都在）。
// 重傳同一個 id 是安全的（檔案覆寫）
export async function uploadCookPhotoFiles(
  userId: string,
  id: string,
  blobs: { full: Blob; feed: Blob; thumb: Blob },
): Promise<void> {
  const paths = userPhotoPaths(userId, id);
  await Promise.all([
    uploadFile(paths.storage, blobs.full),
    uploadFile(paths.feed, blobs.feed),
    uploadFile(paths.thumb, blobs.thumb),
  ]);
}
