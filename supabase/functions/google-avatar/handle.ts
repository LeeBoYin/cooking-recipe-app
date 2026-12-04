// google-avatar 的處理流程（和 Deno.serve、Supabase 用戶端分開，才能單獨測試）。
// 02 M：註冊完成後，後端把 Google 帳號的大頭貼下載一次、存進自己的儲存空間；不直接連 Google 的圖片網址。
// 伺服器去抓外面的網址，所以規則很嚴：
// - 網址只從 Auth 回傳的使用者資料讀（不收前端傳來的網址）；
// - 只收 https 的 *.googleusercontent.com（443、不帶帳密），轉址的每一跳都重新檢查；
// - Google 的圖片網址尾巴加 `=s400-c-rw`，直接拿到 400×400 的 WebP（不用在 Deno 轉檔）；
// - 整段 8 秒、檔案 512 KB 上限（超過是錯誤，不截斷）、content-type 要是 image/webp、檔頭與尺寸要對。
// 任何失敗都只回 `failed`（紀錄只有原因代號，不含網址），註冊不受影響。

export const ALLOWED_HOST_SUFFIX = '.googleusercontent.com';
export const AVATAR_SIZE = 400;
export const MIN_SIZE = 64;
export const MAX_BYTES = 512 * 1024;
export const TIMEOUT_MS = 8_000;
export const MAX_REDIRECTS = 3;

export type FailReason = 'blocked' | 'bad_status' | 'bad_type' | 'too_large' | 'timeout' | 'bad_image' | 'network';

export class FetchError extends Error {
  constructor(public reason: FailReason) {
    super(reason);
  }
}

// 只收 https、443、不帶帳密、主機是 googleusercontent.com 的子網域
export function isAllowedUrl(u: URL): boolean {
  if (u.protocol !== 'https:') return false;
  if (u.username || u.password) return false;
  if (u.port !== '' && u.port !== '443') return false;
  return u.hostname.endsWith(ALLOWED_HOST_SUFFIX) && u.hostname.length > ALLOWED_HOST_SUFFIX.length;
}

// 使用者資料裡的頭像網址：先看 Google 身分（只有登入流程寫得進去），再看使用者資料（raw_user_meta_data）
interface AuthUserLike {
  identities?: { provider?: string; identity_data?: Record<string, unknown> | null }[] | null;
  user_metadata?: Record<string, unknown> | null;
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v.length > 0 && v.length <= 2000 ? v : null;
}

export function pickAvatarUrl(user: AuthUserLike): string | null {
  const google = user.identities?.find((i) => i.provider === 'google')?.identity_data;
  const meta = user.user_metadata;
  return str(google?.avatar_url) ?? str(google?.picture) ?? str(meta?.avatar_url) ?? str(meta?.picture);
}

// 要下載的網址：不是允許的網域回 null；尺寸參數（`=s96-c` 這種）換成 400 正方形、WebP
export function downloadUrl(raw: string): URL | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (!isAllowedUrl(u)) return null;
  const path = u.pathname.replace(/=[A-Za-z0-9-]+$/, '');
  const out = new URL(`${u.origin}${path}=s${AVATAR_SIZE}-c-rw`);
  return isAllowedUrl(out) ? out : null;
}

// WebP 的寬高（VP8、VP8L、VP8X 三種）；不是 WebP 或格式不對回 null
export function webpSize(b: Uint8Array): { width: number; height: number } | null {
  const tag = (o: number) => String.fromCharCode(b[o]!, b[o + 1]!, b[o + 2]!, b[o + 3]!);
  if (b.length < 30 || tag(0) !== 'RIFF' || tag(8) !== 'WEBP') return null;
  const kind = tag(12);
  if (kind === 'VP8 ') {
    if (b[23] !== 0x9d || b[24] !== 0x01 || b[25] !== 0x2a) return null;
    return { width: (b[26]! | (b[27]! << 8)) & 0x3fff, height: (b[28]! | (b[29]! << 8)) & 0x3fff };
  }
  if (kind === 'VP8L') {
    if (b[20] !== 0x2f) return null;
    return {
      width: 1 + (b[21]! | ((b[22]! & 0x3f) << 8)),
      height: 1 + ((b[22]! >> 6) | (b[23]! << 2) | ((b[24]! & 0x0f) << 10)),
    };
  }
  if (kind === 'VP8X') {
    return {
      width: 1 + (b[24]! | (b[25]! << 8) | (b[26]! << 16)),
      height: 1 + (b[27]! | (b[28]! << 8) | (b[29]! << 16)),
    };
  }
  return null;
}

// 檔頭是 WebP、正方形、邊長在 MIN_SIZE～AVATAR_SIZE 之間
export function isUsableAvatar(b: Uint8Array): boolean {
  const s = webpSize(b);
  return s !== null && s.width === s.height && s.width >= MIN_SIZE && s.width <= AVATAR_SIZE;
}

export interface FetchDeps {
  fetch: (url: string, init: { headers: Record<string, string>; redirect: 'manual'; signal: AbortSignal }) => Promise<Response>;
}

// 讀回應內容，超過 maxBytes 就丟 too_large（頭像不能截斷）
export async function readCapped(res: Response, maxBytes = MAX_BYTES): Promise<Uint8Array> {
  const reader = res.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.length;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new FetchError('too_large');
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

// 下載頭像：轉址手動跟，每一跳都要是允許的網域；整段（含讀內容）共用同一個逾時
export async function downloadAvatar(rawUrl: string, deps: FetchDeps, timeoutMs = TIMEOUT_MS): Promise<Uint8Array> {
  let current = downloadUrl(rawUrl);
  if (!current) throw new FetchError('blocked');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const res = await deps.fetch(current.toString(), {
        headers: { accept: 'image/webp', 'user-agent': 'Mozilla/5.0 (compatible; AvatarImport/1.0)' },
        redirect: 'manual',
        signal: controller.signal,
      });
      if (res.status >= 300 && res.status < 400 && res.headers.has('location')) {
        await res.body?.cancel().catch(() => {});
        let next: URL;
        try {
          next = new URL(res.headers.get('location')!, current);
        } catch {
          throw new FetchError('blocked');
        }
        if (!isAllowedUrl(next)) throw new FetchError('blocked');
        current = next;
        continue;
      }
      if (res.status !== 200) {
        await res.body?.cancel().catch(() => {});
        throw new FetchError('bad_status');
      }
      const type = (res.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
      if (type !== 'image/webp') {
        await res.body?.cancel().catch(() => {});
        throw new FetchError('bad_type');
      }
      const length = Number(res.headers.get('content-length') ?? '0');
      if (Number.isFinite(length) && length > MAX_BYTES) {
        await res.body?.cancel().catch(() => {});
        throw new FetchError('too_large');
      }
      const bytes = await readCapped(res);
      if (!isUsableAvatar(bytes)) throw new FetchError('bad_image');
      return bytes;
    }
    throw new FetchError('blocked'); // 轉址太多次
  } catch (e) {
    if (e instanceof FetchError) throw e;
    throw new FetchError(controller.signal.aborted ? 'timeout' : 'network');
  } finally {
    clearTimeout(timer);
  }
}

export interface AvatarDeps extends FetchDeps {
  newId(): string;
  // 還沒有大頭貼、剛註冊不久（資料庫的 can_import_google_avatar）；查詢失敗丟錯
  canImport(): Promise<boolean>;
  upload(path: string, bytes: Uint8Array): Promise<void>;
  setAvatar(photoId: string): Promise<void>;
  removeFile(path: string): Promise<void>;
}

export type AvatarResult =
  | { status: 200; result: 'imported' | 'skipped' | 'failed' }
  | { status: 401; error: 'unauthorized' };

export async function handleGoogleAvatar(user: (AuthUserLike & { id: string }) | null, deps: AvatarDeps): Promise<AvatarResult> {
  if (!user) return { status: 401, error: 'unauthorized' };
  try {
    if (!(await deps.canImport())) return { status: 200, result: 'skipped' };
    const url = pickAvatarUrl(user);
    if (!url) return { status: 200, result: 'skipped' };
    const bytes = await downloadAvatar(url, deps);
    const id = deps.newId();
    const path = `users/${user.id}/avatar/${id}.webp`;
    await deps.upload(path, bytes);
    try {
      await deps.setAvatar(id);
    } catch (e) {
      await deps.removeFile(path).catch(() => {});
      throw e;
    }
    return { status: 200, result: 'imported' };
  } catch (e) {
    console.error('google-avatar: failed', e instanceof FetchError ? e.reason : 'internal');
    return { status: 200, result: 'failed' };
  }
}
