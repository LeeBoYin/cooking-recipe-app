// share 的處理流程（和 Deno.serve、Supabase 用戶端分開，才能單獨測試）。
// 權限全部由資料庫判斷（public_cook、public_cook_og）：看不到一律回 null，這裡一律回同一種 not_found，不透露原因。
// 往外送的欄位在這裡逐一寫出來；資料庫給的路徑只拿來簽網址，不往外送。紀錄（log）只有階段，不含 token 與內容。
import { sharePreviewText } from '../../../packages/core/src/index.ts';

// 停止公開後，已經拿到的照片網址最多再有效這麼久（04 ADR-07）
export const PHOTO_URL_TTL_SECONDS = 3600;

export interface CookRow {
  title: string;
  subtitle: string | null;
  cooked_on: string;
  body: string | null;
  author_name: string;
  author_avatar_path: string | null;
  photos: { path: string; width: number; height: number }[];
  references: {
    url: string;
    kind: string;
    title: string | null;
    thumbnail_url: string | null;
    site_name: string | null;
    domain: string;
    embeddable: boolean;
  }[];
  continues_friend: boolean;
  reactor_count: number;
  comment_count: number;
}

export interface OgRow {
  title: string;
  subtitle: string | null;
  body: string | null;
  author_name: string;
  image_id: string | null;
  image_path: string | null;
}

export interface ShareDeps {
  cook(token: string): Promise<CookRow | null>;
  og(token: string): Promise<OgRow | null>;
  /** 路徑 → 簽名網址；簽不出來的不放進去 */
  sign(paths: string[], ttlSeconds: number): Promise<Record<string, string>>;
  /** 檔案不在時回 null */
  downloadPreview(path: string): Promise<Blob | null>;
  /** 限速用：呼叫者位址打亂後的代碼（source.ts） */
  sourceHash(req: Request): Promise<string>;
  join(token: string, name: string, sourceHash: string): Promise<JoinResult>;
}

export type JoinResult = 'ok' | 'not_found' | 'limited';

export const JOIN_NAME_MAX = 20;

/** 訪客填的名字：換行、控制字元併成一個空格，拿掉看不見的方向控制字元；空白或超過 20 字回 null */
export function cleanName(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 200) return null;
  const name = raw
    .replace(/[\u200B\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '')
    .replace(/[\s\p{Cc}]+/gu, ' ')
    .trim();
  const length = Array.from(name).length;
  return length >= 1 && length <= JOIN_NAME_MAX ? name : null;
}

const HEADERS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, apikey, content-type, x-client-info',
  'access-control-allow-methods': 'POST, OPTIONS',
  // 停止公開後任何一層都不能還留著舊的回應
  'cache-control': 'private, no-store',
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...HEADERS, 'content-type': 'application/json' } });
}

const notFound = () => json({ error: 'not_found' }, 404);

export type ShareRequest = { action: 'og' | 'image' | 'view' | 'join'; token: string | null; name: string | null };

/** 動作不認得回 null；token 格式不對時是 null，之後和不存在的一樣回 not_found */
export function parseRequest(raw: unknown): ShareRequest | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { action, token, name } = raw as Record<string, unknown>;
  if (action !== 'og' && action !== 'image' && action !== 'view' && action !== 'join') return null;
  return {
    action,
    token: typeof token === 'string' && /^[A-Za-z0-9_-]{22}$/.test(token) ? token : null,
    name: action === 'join' ? cleanName(name) : null,
  };
}

async function og(deps: ShareDeps, token: string): Promise<Response> {
  const row = await deps.og(token);
  if (!row) return notFound();
  const text = sharePreviewText({ title: row.title, subtitle: row.subtitle, body: row.body, authorName: row.author_name });
  return json({ title: text.title, description: text.description, imageAlt: row.title, imageId: row.image_id });
}

async function image(deps: ShareDeps, token: string): Promise<Response> {
  const row = await deps.og(token);
  if (!row?.image_path) return notFound();
  const file = await deps.downloadPreview(row.image_path);
  if (!file) return notFound();
  return new Response(file, { status: 200, headers: { ...HEADERS, 'content-type': 'image/jpeg' } });
}

async function view(deps: ShareDeps, token: string): Promise<Response> {
  const row = await deps.cook(token);
  if (!row) return notFound();
  const paths = row.photos.map((p) => p.path);
  if (row.author_avatar_path) paths.push(row.author_avatar_path);
  const urls = paths.length > 0 ? await deps.sign(paths, PHOTO_URL_TTL_SECONDS) : {};
  return json({
    title: row.title,
    subtitle: row.subtitle,
    cookedOn: row.cooked_on,
    body: row.body,
    authorName: row.author_name,
    authorAvatarUrl: (row.author_avatar_path && urls[row.author_avatar_path]) || null,
    photos: row.photos.flatMap((p) => {
      const url = urls[p.path];
      return url ? [{ url, width: p.width, height: p.height }] : [];
    }),
    references: row.references.map((r) => ({
      url: r.url,
      kind: r.kind,
      title: r.title,
      thumbnailUrl: r.thumbnail_url,
      siteName: r.site_name,
      domain: r.domain,
      embeddable: r.embeddable,
    })),
    continuesFriend: row.continues_friend,
    reactorCount: row.reactor_count,
    commentCount: row.comment_count,
  });
}

// 沒登入的人唯一能寫入的地方。名字不寫進紀錄
async function join(deps: ShareDeps, req: Request, token: string, name: string | null): Promise<Response> {
  if (!name) return json({ error: 'invalid_request' }, 400);
  const result = await deps.join(token, name, await deps.sourceHash(req));
  if (result === 'not_found') return notFound();
  if (result === 'limited') return json({ error: 'limited' }, 429);
  return json({ ok: true });
}

export async function handleShare(req: Request, deps: ShareDeps): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: HEADERS });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return json({ error: 'invalid_request' }, 400);
  }
  const parsed = parseRequest(raw);
  if (!parsed) return json({ error: 'invalid_request' }, 400);
  if (!parsed.token) return notFound();
  try {
    switch (parsed.action) {
      case 'og':
        return await og(deps, parsed.token);
      case 'image':
        return await image(deps, parsed.token);
      case 'view':
        return await view(deps, parsed.token);
      case 'join':
        return await join(deps, req, parsed.token, parsed.name);
    }
  } catch (err) {
    console.error('share failed', parsed.action, err instanceof Error ? err.message : 'unknown');
    return json({ error: 'server_error' }, 500);
  }
}
