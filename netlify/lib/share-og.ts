// 公開分享頁 /s/<token> 的邊緣處理（02 L〈公開頁的預覽卡片〉、04 ADR-07）：
// - 頁面：向 share 函式查標題、說明與預覽圖，改寫 index.html 的 meta；查不到、失敗或逾時就用靜態的預設值。
// - /s/<token>/og.jpg：share 函式確認連結還有效才給圖。
// 不論成敗都不收錄、不快取、點外部連結不帶出網址（裡面有 token）。
import { rewriteOgHtml } from './og-html.ts';

const LOOKUP_TIMEOUT_MS = 1500;
const IMAGE_TIMEOUT_MS = 8000;

const PRIVATE_HEADERS = {
  // 停止公開後邊緣節點與瀏覽器都不能還留著
  'cache-control': 'private, no-store',
  'x-robots-tag': 'noindex',
  'referrer-policy': 'no-referrer',
};

export interface SharePath {
  token: string;
  kind: 'page' | 'image';
}

export function matchSharePath(pathname: string): SharePath | null {
  const m = /^\/s\/([A-Za-z0-9_-]{22})(\/og\.jpg|\/)?$/.exec(pathname);
  if (!m) return null;
  return { token: m[1]!, kind: m[2] === '/og.jpg' ? 'image' : 'page' };
}

export interface ShareOg {
  title: string;
  description: string;
  imageAlt: string;
  /** 空的＝還沒有自己的預覽圖，用全站預設的 */
  imageId: string | null;
}

export function shareOgHtml(html: string, origin: string, token: string, og: ShareOg): string {
  const url = `${origin.replace(/\/+$/, '')}/s/${token}`;
  return rewriteOgHtml(html, {
    title: og.title,
    description: og.description,
    url,
    type: 'article',
    // 換圖就換 v，平台才會重抓
    image: og.imageId ? { url: `${url}/og.jpg?v=${encodeURIComponent(og.imageId)}`, type: 'image/jpeg', alt: og.imageAlt } : undefined,
  });
}

export interface ShareEnv {
  supabaseUrl: string;
  publishableKey: string;
  publicOrigin: string;
}

export interface ShareEdgeDeps {
  next: () => Promise<Response>;
  env: ShareEnv;
  fetch: typeof fetch;
}

function askShare(deps: ShareEdgeDeps, action: 'og' | 'image', token: string, timeout: number): Promise<Response> {
  return deps.fetch(`${deps.env.supabaseUrl.replace(/\/+$/, '')}/functions/v1/share`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', apikey: deps.env.publishableKey },
    body: JSON.stringify({ action, token }),
    signal: AbortSignal.timeout(timeout),
  });
}

async function lookup(deps: ShareEdgeDeps, token: string): Promise<ShareOg | null> {
  try {
    const res = await askShare(deps, 'og', token, LOOKUP_TIMEOUT_MS);
    if (!res.ok) return null;
    const body = (await res.json()) as Partial<ShareOg> | null;
    if (typeof body?.title !== 'string' || typeof body.description !== 'string') return null;
    return {
      title: body.title,
      description: body.description,
      imageAlt: typeof body.imageAlt === 'string' ? body.imageAlt : '',
      imageId: typeof body.imageId === 'string' ? body.imageId : null,
    };
  } catch {
    return null;
  }
}

async function image(deps: ShareEdgeDeps, token: string): Promise<Response> {
  const notFound = () => new Response(null, { status: 404, headers: PRIVATE_HEADERS });
  if (!deps.env.supabaseUrl || !deps.env.publishableKey) return notFound();
  try {
    const res = await askShare(deps, 'image', token, IMAGE_TIMEOUT_MS);
    if (!res.ok) return notFound();
    return new Response(await res.arrayBuffer(), { status: 200, headers: { ...PRIVATE_HEADERS, 'content-type': 'image/jpeg' } });
  } catch {
    return notFound();
  }
}

export async function handleShareRequest(request: Request, deps: ShareEdgeDeps): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') return await deps.next();
  const reqUrl = new URL(request.url);
  const path = matchSharePath(reqUrl.pathname);
  if (path?.kind === 'image') {
    const res = await image(deps, path.token);
    return request.method === 'HEAD' ? new Response(null, res) : res;
  }

  const response = await deps.next();
  if (!(response.headers.get('content-type') ?? '').toLowerCase().includes('text/html')) return response;

  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(PRIVATE_HEADERS)) headers.set(key, value);
  const init = { status: response.status, statusText: response.statusText, headers };

  const og = path && deps.env.supabaseUrl && deps.env.publishableKey ? await lookup(deps, path.token) : null;
  // 查不到就原封不動（預設的標題、說明與圖），不透露原本的內容
  if (!path || !og) return new Response(response.body, init);

  const html = shareOgHtml(await response.text(), deps.env.publicOrigin || reqUrl.origin, path.token, og);
  headers.delete('content-length');
  headers.delete('etag');
  return new Response(request.method === 'HEAD' ? null : html, init);
}
