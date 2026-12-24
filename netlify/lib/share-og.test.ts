import { assertEquals, assertStringIncludes } from 'jsr:@std/assert@1';
import { handleShareRequest, matchSharePath, shareOgHtml, type ShareEdgeDeps } from './share-og.ts';

const TOKEN = 'AbCdEfGhIjKlMnOpQr-_12';
const ORIGIN = 'https://tsu-siann.today';
const indexHtml = () => Deno.readTextFile(new URL('../../apps/web/index.html', import.meta.url));

function deps(reply: () => Response | Promise<Response>, html = '<title>煮啥</title>'): ShareEdgeDeps & { asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    env: { supabaseUrl: 'https://x.supabase.co/', publishableKey: 'pk', publicOrigin: ORIGIN },
    next: () => Promise.resolve(new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', etag: '"a"' } })),
    fetch: ((url: string, init: RequestInit) => {
      asked.push(`${url} ${init.body}`);
      return Promise.resolve(reply());
    }) as typeof fetch,
  };
}

const get = (path: string) => new Request(`${ORIGIN}${path}`);
const OG = { title: '小美做的三杯雞', description: '這次少放糖', imageAlt: '三杯雞', imageId: 'img-1' };

Deno.test('matchSharePath：只認 22 個字的 token 與 og.jpg', () => {
  assertEquals(matchSharePath(`/s/${TOKEN}`), { token: TOKEN, kind: 'page' });
  assertEquals(matchSharePath(`/s/${TOKEN}/`), { token: TOKEN, kind: 'page' });
  assertEquals(matchSharePath(`/s/${TOKEN}/og.jpg`), { token: TOKEN, kind: 'image' });
  assertEquals(matchSharePath('/s/short'), null);
  assertEquals(matchSharePath(`/s/${TOKEN}/other`), null);
  assertEquals(matchSharePath(`/invite/${TOKEN}`), null);
});

Deno.test('shareOgHtml：改寫真實的 index.html，內容完整跳脫', async () => {
  const out = shareOgHtml(await indexHtml(), ORIGIN, TOKEN, { ...OG, title: '"><script>$1', description: 'A & B' });
  assertStringIncludes(out, '<title>&quot;&gt;&lt;script&gt;$1</title>');
  assertStringIncludes(out, '<meta property="og:title" content="&quot;&gt;&lt;script&gt;$1" />');
  assertStringIncludes(out, '<meta property="og:description" content="A &amp; B" />');
  assertStringIncludes(out, '<meta property="og:type" content="article" />');
  assertStringIncludes(out, `<meta property="og:url" content="${ORIGIN}/s/${TOKEN}" />`);
  assertStringIncludes(out, `<meta property="og:image" content="${ORIGIN}/s/${TOKEN}/og.jpg?v=img-1" />`);
  assertStringIncludes(out, '<meta property="og:image:type" content="image/jpeg" />');
  assertStringIncludes(out, '<meta property="og:image:alt" content="三杯雞" />');
  assertStringIncludes(out, '<meta property="og:image:width" content="1200" />');
});

Deno.test('shareOgHtml：沒有自己的預覽圖時用預設的分享圖，標題照樣是這一筆的', async () => {
  const out = shareOgHtml(await indexHtml(), ORIGIN, TOKEN, { ...OG, imageId: null });
  assertStringIncludes(out, '<title>小美做的三杯雞</title>');
  assertStringIncludes(out, 'og-v4.png');
  assertStringIncludes(out, '<meta property="og:image:type" content="image/png" />');
});

Deno.test('頁面：改寫 meta，不快取、不收錄、不帶出網址', async () => {
  const d = deps(() => Response.json(OG));
  const res = await handleShareRequest(get(`/s/${TOKEN}`), d);
  assertStringIncludes(await res.text(), '<title>小美做的三杯雞</title>');
  assertEquals(res.headers.get('cache-control'), 'private, no-store');
  assertEquals(res.headers.get('x-robots-tag'), 'noindex');
  assertEquals(res.headers.get('referrer-policy'), 'no-referrer');
  assertEquals(res.headers.get('etag'), null);
  assertEquals(d.asked, [`https://x.supabase.co/functions/v1/share {"action":"og","token":"${TOKEN}"}`]);
});

Deno.test('頁面：連結失效、函式出錯、逾時、回的東西不對，都用預設值', async () => {
  const replies: (() => Response | Promise<Response>)[] = [
    () => Response.json({ error: 'not_found' }, { status: 404 }),
    () => new Response('boom', { status: 500 }),
    () => Promise.reject(new DOMException('timeout', 'TimeoutError')),
    () => Response.json({ title: 1 }),
  ];
  for (const reply of replies) {
    const res = await handleShareRequest(get(`/s/${TOKEN}`), deps(reply));
    assertEquals(await res.text(), '<title>煮啥</title>');
    assertEquals(res.headers.get('x-robots-tag'), 'noindex');
    assertEquals(res.headers.get('cache-control'), 'private, no-store');
  }
});

Deno.test('頁面：網址不對的不查，也不收錄', async () => {
  const d = deps(() => Response.json(OG));
  const res = await handleShareRequest(get('/s/short'), d);
  assertEquals(await res.text(), '<title>煮啥</title>');
  assertEquals(res.headers.get('x-robots-tag'), 'noindex');
  assertEquals(d.asked, []);
});

Deno.test('預覽圖：連結有效才給圖', async () => {
  const ok = await handleShareRequest(get(`/s/${TOKEN}/og.jpg?v=img-1`), deps(() => new Response(new Uint8Array([1, 2, 3]))));
  assertEquals(ok.status, 200);
  assertEquals(ok.headers.get('content-type'), 'image/jpeg');
  assertEquals(ok.headers.get('cache-control'), 'private, no-store');
  assertEquals(new Uint8Array(await ok.arrayBuffer()), new Uint8Array([1, 2, 3]));

  const gone = await handleShareRequest(get(`/s/${TOKEN}/og.jpg?v=img-1`), deps(() => new Response(null, { status: 404 })));
  assertEquals(gone.status, 404);
  assertEquals(gone.headers.get('x-robots-tag'), 'noindex');
});
