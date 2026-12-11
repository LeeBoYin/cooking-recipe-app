// Netlify Edge Function：只攔截 /invite/*（見 netlify.toml）。
// 連結貼到 LINE、Messenger、iMessage 時，爬蟲不跑 JavaScript，這裡在邊緣節點唯讀查詢邀請者暱稱，
// 動態改寫 HTML 的 <title>、og:title、og:description 與 og:url；任何錯誤、過期或逾時都安靜降級回靜態 index.html。
import { buildInviteOgTags, extractInviteToken, rewriteOgHtml } from './invite-og-lib.ts';

interface EdgeContext {
  next: () => Promise<Response>;
}

declare const Netlify: { env?: { get(key: string): string | undefined } } | undefined;

const LOOKUP_TIMEOUT_MS = 1500;

function readEnv(key: string): string {
  const fromNetlify = typeof Netlify !== 'undefined' ? Netlify?.env?.get(key) : undefined;
  if (fromNetlify) return fromNetlify.trim();
  try {
    return Deno.env.get(key)?.trim() ?? '';
  } catch {
    return '';
  }
}

export default async function handler(request: Request, context: EdgeContext): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return await context.next();
  }

  const reqUrl = new URL(request.url);
  const token = extractInviteToken(reqUrl.pathname);
  const response = await context.next();
  if (!token) return response;

  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.toLowerCase().includes('text/html')) return response;

  const supabaseUrl = readEnv('VITE_SUPABASE_URL').replace(/\/+$/, '');
  const publishableKey = readEnv('VITE_SUPABASE_PUBLISHABLE_KEY');
  if (!supabaseUrl || !publishableKey) return response;

  let inviterName: string | null = null;
  try {
    const res = await fetch(`${supabaseUrl}/functions/v1/accept-invite`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        apikey: publishableKey,
      },
      body: JSON.stringify({ action: 'og', token }),
      signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
    });
    if (!res.ok) return response;
    const body = (await res.json().catch(() => null)) as { ok?: unknown; inviterName?: unknown } | null;
    if (!body || body.ok !== true) return response;
    inviterName = typeof body.inviterName === 'string' ? body.inviterName : null;
  } catch {
    return response;
  }

  const origin = readEnv('VITE_PUBLIC_ORIGIN') || reqUrl.origin;
  const tags = buildInviteOgTags(origin, token, inviterName);
  const html = rewriteOgHtml(await response.text(), tags);

  const headers = new Headers(response.headers);
  headers.delete('content-length');
  // 連結被撤銷或用掉後不留在邊緣節點快取
  headers.set('cache-control', 'private, no-store');

  return new Response(request.method === 'HEAD' ? null : html, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
