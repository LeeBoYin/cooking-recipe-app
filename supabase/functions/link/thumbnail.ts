// 縮圖副本：縮圖網址會過期時（CDN 的簽章網址），抓卡片時存一份到 Storage 的 link-thumbnails，
// 卡片改用我們的公開網址（02 D「抓卡片的層次」）。存不成就留原本的網址，不算錯誤。
import { BlockedError, readLimited, safeFetch, type FetchDeps } from './ssrf.ts';

export const THUMBNAIL_BUCKET = 'link-thumbnails';
export const MAX_THUMBNAIL_BYTES = 512000;

// 網址帶到期時間的參數：Meta（Facebook、Instagram）的 oe、TikTok 的 x-expires、
// CloudFront 與 Google Cloud 的 Expires、AWS 簽章的 X-Amz-Expires。其他平台也會過期時，加在這裡
const EXPIRING_PARAMS = ['oe', 'x-expires', 'expires', 'x-amz-expires', 'x-goog-expires'];

export function isExpiringUrl(raw: string): boolean {
  try {
    const names = [...new URL(raw).searchParams.keys()].map((k) => k.toLowerCase());
    return names.some((k) => EXPIRING_PARAMS.includes(k));
  } catch {
    return false;
  }
}

const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' };

export interface ThumbnailDeps extends FetchDeps {
  now(): number;
  // 存進 link-thumbnails（同一個路徑就覆寫），回傳公開網址
  storeThumbnail?(path: string, bytes: Uint8Array, contentType: string): Promise<string>;
}

// 路徑用祖先鍵值的雜湊：同一個祖先重抓時覆寫同一個檔案；網址加 v= 讓瀏覽器拿到新的那張
export async function copyThumbnail(url: string, key: string, deps: ThumbnailDeps, signal: AbortSignal): Promise<string | null> {
  if (!deps.storeThumbnail) return null;
  try {
    const { response } = await safeFetch(url, deps, signal);
    const type = (response.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
    const ext = EXT[type];
    if (!response.ok || !ext) {
      await response.body?.cancel();
      return null;
    }
    const bytes = await readLimited(response, MAX_THUMBNAIL_BYTES + 1);
    if (bytes.length === 0 || bytes.length > MAX_THUMBNAIL_BYTES) return null;
    const publicUrl = await deps.storeThumbnail(`${await sha256Hex(key)}.${ext}`, bytes, type);
    return `${publicUrl}?v=${deps.now()}`;
  } catch (e) {
    console.error('link: thumbnail failed', e instanceof BlockedError ? e.reason : 'fetch_error');
    return null;
  }
}

async function sha256Hex(s: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}
