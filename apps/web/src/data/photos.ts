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

// 畫面上用到的大頭貼只要縮圖的路徑（列表一起帶來的也只有路徑）
export type AvatarPhoto = Pick<Photo, 'thumb_path'>;

// 一次讀好幾個人的大頭貼（看得到的人由 RLS 判斷；沒有或看不到的人不在結果裡）
async function fetchAvatars(userIds: string[]): Promise<Map<string, AvatarPhoto>> {
  const out = new Map<string, AvatarPhoto>();
  for (let i = 0; i < userIds.length; i += AVATAR_BATCH_MAX) {
    const { data, error } = await supabase().rpc('avatar_paths', { p_user_ids: userIds.slice(i, i + AVATAR_BATCH_MAX) });
    if (error) throw error;
    for (const r of data) out.set(r.user_id, { thumb_path: r.thumb_path });
  }
  return out;
}

export const AVATAR_BATCH_MAX = 100;
const AVATAR_BATCH_WAIT_MS = 10;

// 同一瞬間掛上的好幾個頭像，合成一次請求：每個人各自讀一次 photos 的話，列表越長越慢
export function createBatchLoader<T>(
  fetchMany: (keys: string[]) => Promise<Map<string, T>>,
  waitMs = AVATAR_BATCH_WAIT_MS,
): (key: string) => Promise<T | null> {
  let pending = new Map<string, { resolve: (v: T | null) => void; reject: (e: unknown) => void }[]>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  const flush = () => {
    const batch = pending;
    pending = new Map();
    timer = null;
    fetchMany([...batch.keys()]).then(
      (found) => {
        for (const [key, waiters] of batch) for (const w of waiters) w.resolve(found.get(key) ?? null);
      },
      (e) => {
        for (const waiters of batch.values()) for (const w of waiters) w.reject(e);
      },
    );
  };
  return (key) =>
    new Promise<T | null>((resolve, reject) => {
      const waiters = pending.get(key);
      if (waiters) waiters.push({ resolve, reject });
      else pending.set(key, [{ resolve, reject }]);
      timer ??= setTimeout(flush, waitMs);
    });
}

// 某人的大頭貼（沒有或看不到時是 null）；同一瞬間要的人合成一次請求
export const getAvatar: (userId: string) => Promise<AvatarPhoto | null> = createBatchLoader(fetchAvatars);

// 換大頭貼：400px 的檔案傳完才建立資料列（set_avatar 同一個交易刪掉舊的）；
// 舊檔交給每週的孤兒照片檔掃描。重試同一個 id 是安全的（檔案覆寫、資料列重建）
export async function replaceAvatar(userId: string, id: string, blob: Blob): Promise<void> {
  await uploadFile(avatarPath(userId, id), blob);
  const { error } = await supabase().rpc('set_avatar', { p_photo_id: id });
  if (error) throw error;
}

export async function removeFiles(paths: string[]): Promise<void> {
  if (paths.length === 0) return;
  const { error } = await supabase().storage.from(BUCKET).remove(paths);
  if (error) throw error;
}

// 發佈成功後，把草稿換下來的照片檔刪掉（三個尺寸）。先問資料庫：還有資料列的一律不刪
// （例如上一次發佈其實成功了、用的是另一份照片）。沒刪到的交給每週的孤兒照片檔掃描
export async function removeUnusedPhotoFiles(userId: string, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const { data, error } = await supabase().from('photos').select('id').in('id', ids);
  if (error) throw error;
  const used = new Set(data.map((r) => r.id));
  await removeFiles(ids.filter((id) => !used.has(id)).flatMap((id) => Object.values(userPhotoPaths(userId, id))));
}

export async function uploadFile(path: string, blob: Blob): Promise<void> {
  const { error } = await supabase()
    .storage.from(BUCKET)
    .upload(path, blob, { contentType: 'image/webp', upsert: true, cacheControl: '31536000' });
  if (error) throw error;
}

// 簽名網址：到期時間對齊「後天凌晨」（當地時間），同一天內不重新簽，瀏覽器的快取才用得上。
// 網址連同到期時間記在手機（localStorage），重開 App 沿用同一個網址，照片才不用整批重新下載；
// 到期前一小時就不再沿用。網址在到期前等於那張照片的鑰匙，和瀏覽器快取裡的照片一樣留在這支手機，登出時清掉。
type UrlEntry = { url: string; expiresAt: number };
const STORE_KEY = 'photo-urls:v1';
const STORE_MAX = 1500;
const REUSE_MARGIN_MS = 3_600_000;

// 去掉快到期的，太多時留下最晚到期的（最新簽的）
export function pruneUrlEntries(entries: [string, UrlEntry][], now: number, max = STORE_MAX): [string, UrlEntry][] {
  const live = entries.filter(([, e]) => e.expiresAt - now > REUSE_MARGIN_MS);
  if (live.length <= max) return live;
  return live.sort((a, b) => b[1].expiresAt - a[1].expiresAt).slice(0, max);
}

function loadStoredUrls(): Map<string, UrlEntry> {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return new Map();
    const entries = parsed.filter(
      (x): x is [string, UrlEntry] =>
        Array.isArray(x) && typeof x[0] === 'string' && typeof x[1]?.url === 'string' && typeof x[1]?.expiresAt === 'number',
    );
    return new Map(pruneUrlEntries(entries, Date.now()));
  } catch {
    return new Map();
  }
}

const urlCache = loadStoredUrls();
let saveTimer: ReturnType<typeof setTimeout> | undefined;

function scheduleSave() {
  if (saveTimer !== undefined) return;
  saveTimer = setTimeout(() => {
    saveTimer = undefined;
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(pruneUrlEntries([...urlCache], Date.now())));
    } catch {
      // 寫不進去（空間滿、無痕模式）就只留在這次開啟期間
    }
  }, 1000);
}

// 登出（或登入狀態沒了）：網址全部清掉，換帳號不會沿用上一個人的
export function clearPhotoUrlCache(): void {
  urlCache.clear();
  if (saveTimer !== undefined) {
    clearTimeout(saveTimer);
    saveTimer = undefined;
  }
  try {
    localStorage.removeItem(STORE_KEY);
  } catch {
    // 讀寫不到就算了
  }
}

function expiryAfterTomorrow(now = new Date()): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 2);
}

// 已經簽好、還能用的網址（同步讀，不發請求）：畫面第一格就有網址，瀏覽器的圖片快取才接得上
export function peekPhotoUrls(paths: string[]): Record<string, string> {
  const now = Date.now();
  const out: Record<string, string> = {};
  for (const p of paths) {
    const hit = urlCache.get(p);
    if (hit && hit.expiresAt - now > REUSE_MARGIN_MS) out[p] = hit.url;
  }
  return out;
}

export async function signPhotoUrls(paths: string[]): Promise<Record<string, string>> {
  const now = Date.now();
  const out: Record<string, string> = {};
  const missing: string[] = [];
  for (const p of paths) {
    const hit = urlCache.get(p);
    if (hit && hit.expiresAt - now > REUSE_MARGIN_MS) out[p] = hit.url;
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
    scheduleSave();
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
