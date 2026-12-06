import { assertEquals } from 'jsr:@std/assert@1';
import { handleLink, refreshAncestor, upsertAncestorArgs, type AncestorRow, type LinkDeps, type UpsertInput } from './handle.ts';

const NOW = Date.parse('2026-12-02T10:00:00Z');

function fakeRow(i: UpsertInput, fetchedAt = new Date(NOW).toISOString()): AncestorRow {
  return {
    id: 'id1', key: i.key, url: i.url, kind: i.kind, title: i.title, thumbnail_url: i.thumbnailUrl, site_name: i.siteName,
    domain: i.domain, embeddable: i.embeddable, fetch_status: i.fetchStatus, fetched_at: fetchedAt, created_at: fetchedAt, updated_at: fetchedAt,
  };
}

interface Setup {
  deps: LinkDeps;
  upserts: UpsertInput[];
  fetched: string[];
  stored: { path: string; size: number; contentType: string }[];
  rate: { value: 'ok' | 'limited' | 'inactive' };
  cache: { row: AncestorRow | null };
}

function setup(routes: Record<string, () => Response> = {}): Setup {
  const upserts: UpsertInput[] = [];
  const fetched: string[] = [];
  const stored: { path: string; size: number; contentType: string }[] = [];
  const rate = { value: 'ok' as 'ok' | 'limited' | 'inactive' };
  const cache = { row: null as AncestorRow | null };
  const deps: LinkDeps = {
    now: () => NOW,
    resolve: () => Promise.resolve(['93.184.216.34']),
    fetch: (u) => {
      fetched.push(u);
      const r = routes[u];
      return Promise.resolve(r ? r() : new Response('nope', { status: 404 }));
    },
    storeThumbnail: (path, bytes, contentType) => {
      stored.push({ path, size: bytes.length, contentType });
      return Promise.resolve(`http://127.0.0.1:54321/storage/v1/object/public/link-thumbnails/${path}`);
    },
    rateCheck: () => Promise.resolve(rate.value),
    find: () => Promise.resolve(cache.row),
    upsert: (i) => {
      upserts.push(i);
      return Promise.resolve(fakeRow(i));
    },
  };
  return { deps, upserts, fetched, stored, rate, cache };
}
const body = (url: unknown) => JSON.stringify({ url });
const html = (head: string) => () => new Response(`<html><head>${head}</head><body></body></html>`, { headers: { 'content-type': 'text/html; charset=utf-8' } });
const json = (o: unknown) => () => new Response(JSON.stringify(o), { headers: { 'content-type': 'application/json' } });
const YT = 'https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent('https://www.youtube.com/watch?v=dQw4w9WgXcQ');

Deno.test('輸入不合格', async () => {
  const s = setup();
  assertEquals((await handleLink(s.deps, 'not json')).status, 400);
  assertEquals((await handleLink(s.deps, body(123))).status, 400);
  assertEquals((await handleLink(s.deps, body(''))).status, 400);
  assertEquals((await handleLink(s.deps, body('https://example.com/' + 'a'.repeat(2000)))).status, 400);
  assertEquals((await handleLink(s.deps, body('紅燒肉'))), { status: 400, error: 'invalid_url' });
  assertEquals((await handleLink(s.deps, 'x'.repeat(9000))).status, 413);
  assertEquals(s.fetched.length, 0);
});

Deno.test('速率：被擋回 429、停用回 403，都不抓網頁', async () => {
  const s = setup();
  s.rate.value = 'limited';
  assertEquals(await handleLink(s.deps, body('https://example.com/a')), { status: 429, error: 'rate_limited' });
  s.rate.value = 'inactive';
  assertEquals(await handleLink(s.deps, body('https://example.com/a')), { status: 403, error: 'forbidden' });
  assertEquals(s.fetched.length, 0);
});

Deno.test('YouTube：oEmbed 抓到，可嵌入', async () => {
  const s = setup({ [YT]: json({ title: '紅燒肉', thumbnail_url: 'https://i.ytimg.com/vi/x/hq.jpg', provider_name: 'YouTube', type: 'video' }) });
  const r = await handleLink(s.deps, body('https://youtu.be/dQw4w9WgXcQ?si=abc'));
  assertEquals(r.status, 200);
  assertEquals(s.upserts[0], {
    key: 'youtube:dQw4w9WgXcQ', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', kind: 'video', title: '紅燒肉',
    thumbnailUrl: 'https://i.ytimg.com/vi/x/hq.jpg', siteName: 'YouTube', domain: 'youtube.com', embeddable: true, fetchStatus: 'ok',
  });
});

Deno.test('YouTube：作者關掉嵌入（oEmbed 401）改讀網頁，不可嵌入', async () => {
  const s = setup({
    [YT]: () => new Response('no', { status: 401 }),
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ': html('<meta property="og:title" content="紅燒肉"><meta property="og:image" content="https://i.ytimg.com/a.jpg">'),
  });
  await handleLink(s.deps, body('https://www.youtube.com/watch?v=dQw4w9WgXcQ'));
  assertEquals(s.upserts[0]!.embeddable, false);
  assertEquals(s.upserts[0]!.title, '紅燒肉');
  assertEquals(s.upserts[0]!.kind, 'video');
});

Deno.test('TikTok：oEmbed 沒有標題與縮圖就讀 OpenGraph', async () => {
  const url = 'https://www.tiktok.com/@a/video/123';
  const s = setup({
    ['https://www.tiktok.com/oembed?url=' + encodeURIComponent(url)]: json({ html: '<blockquote>', type: 'video' }),
    [url]: html('<meta property="og:title" content="炒飯"><meta property="og:image" content="https://p16.tiktokcdn.com/a.jpg">'),
  });
  await handleLink(s.deps, body(url + '?_r=1'));
  assertEquals(s.upserts[0]!.title, '炒飯');
  assertEquals(s.upserts[0]!.key, 'tiktok:123');
  assertEquals(s.upserts[0]!.kind, 'video');
  assertEquals(s.upserts[0]!.fetchStatus, 'ok');
});

Deno.test('Threads、Facebook 的一般貼文、小紅書不硬抓：只有網域與連結', async () => {
  for (const u of ['https://www.threads.net/@a/post/C1a2B3c', 'https://www.facebook.com/a/posts/1', 'https://www.xiaohongshu.com/explore/65abc']) {
    const s = setup();
    await handleLink(s.deps, body(u));
    assertEquals(s.fetched.length, 0, u);
    assertEquals(s.upserts[0]!.fetchStatus, 'failed');
    assertEquals(s.upserts[0]!.kind, 'post');
    assertEquals(s.upserts[0]!.title, null);
  }
});

Deno.test('Facebook 的影片與 Reel：讀 OpenGraph 的縮圖與標題，當影片', async () => {
  const s = setup({
    'https://www.facebook.com/watch/?v=1852196449564912': html(
      '<meta property="og:type" content="video.other"><meta property="og:title" content="533K views &#xb7; 5.1K reactions | 清燉牛肉湯&#10;作法"><meta property="og:image" content="https://scontent.example.net/a.jpg"><title>Facebook</title>',
    ),
  });
  await handleLink(s.deps, body('https://www.facebook.com/reel/1852196449564912?fs=e&rdid=x'));
  assertEquals(s.upserts[0]!.key, 'web:facebook.com/watch?v=1852196449564912');
  assertEquals(s.upserts[0]!.kind, 'video');
  assertEquals(s.upserts[0]!.title, '清燉牛肉湯');
  assertEquals(s.upserts[0]!.thumbnailUrl, 'https://scontent.example.net/a.jpg');
  assertEquals(s.upserts[0]!.fetchStatus, 'ok');
});

Deno.test('Facebook 的影片抓不到：還是影片，只有網域與連結', async () => {
  const s = setup({ 'https://www.facebook.com/watch/?v=1': html('<title>Facebook</title>') });
  await handleLink(s.deps, body('https://www.facebook.com/reel/1'));
  assertEquals(s.upserts[0]!.kind, 'video');
  assertEquals(s.upserts[0]!.title, null);
  assertEquals(s.upserts[0]!.fetchStatus, 'failed');
});

Deno.test('Instagram：讀 OpenGraph 的縮圖與標題；Reel 是影片、一般貼文是貼文', async () => {
  const head = '<meta property="og:type" content="article"><meta property="og:title" content="Airi的日常 on Instagram: &quot;鹽昆布溫拌豆腐&#10;做法&quot;"><meta property="og:image" content="https://scontent.cdninstagram.com/a.jpg"><title>Instagram</title>';
  const s = setup({ 'https://www.instagram.com/reel/Df1zqi0S6gr/': html(head), 'https://www.instagram.com/p/C1a2B3c/': html(head) });
  await handleLink(s.deps, body('https://www.instagram.com/reel/Df1zqi0S6gr/?igsh=x'));
  await handleLink(s.deps, body('https://www.instagram.com/p/C1a2B3c/'));
  assertEquals(s.upserts[0]!.key, 'instagram:Df1zqi0S6gr');
  assertEquals(s.upserts[0]!.kind, 'video');
  assertEquals(s.upserts[0]!.title, '鹽昆布溫拌豆腐');
  assertEquals(s.upserts[0]!.thumbnailUrl, 'https://scontent.cdninstagram.com/a.jpg');
  assertEquals(s.upserts[0]!.fetchStatus, 'ok');
  assertEquals(s.upserts[1]!.kind, 'post');
  assertEquals(s.upserts[1]!.title, '鹽昆布溫拌豆腐');
});

const FB_IMG = 'https://scontent.fbcdn.net/v/a.jpg?oh=1&oe=6938F4E4';
const fbPage = (img = FB_IMG) => html(`<meta property="og:type" content="video.other"><meta property="og:title" content="牛肉湯"><meta property="og:image" content="${img.replaceAll('&', '&amp;')}">`);
const image = (size: number, type = 'image/jpeg') => () => new Response(new Uint8Array(size), { headers: { 'content-type': type } });

Deno.test('縮圖網址會過期：存一份副本，卡片改用副本的網址', async () => {
  const s = setup({ 'https://www.facebook.com/watch/?v=1': fbPage(), [FB_IMG]: image(30000) });
  await handleLink(s.deps, body('https://www.facebook.com/reel/1'));
  assertEquals(s.stored.length, 1);
  assertEquals(s.stored[0]!.contentType, 'image/jpeg');
  assertEquals(s.stored[0]!.size, 30000);
  assertEquals(/^[0-9a-f]{64}\.jpg$/.test(s.stored[0]!.path), true);
  assertEquals(s.upserts[0]!.thumbnailUrl, `http://127.0.0.1:54321/storage/v1/object/public/link-thumbnails/${s.stored[0]!.path}?v=${NOW}`);
  assertEquals(s.upserts[0]!.fetchStatus, 'ok');
});

Deno.test('縮圖存不成：太大、不是圖片、抓不到，都留原本的網址', async () => {
  for (const r of [image(512001), image(100, 'text/html'), () => new Response('x', { status: 403 })]) {
    const s = setup({ 'https://www.facebook.com/watch/?v=1': fbPage(), [FB_IMG]: r });
    await handleLink(s.deps, body('https://www.facebook.com/reel/1'));
    assertEquals(s.stored.length, 0);
    assertEquals(s.upserts[0]!.thumbnailUrl, FB_IMG);
  }
});

Deno.test('縮圖網址不會過期：不存副本', async () => {
  const img = 'https://icook.tw/a.jpg';
  const s = setup({ 'https://icook.tw/recipes/1': html(`<meta property="og:title" content="滷肉飯"><meta property="og:image" content="${img}">`), [img]: image(100) });
  await handleLink(s.deps, body('https://icook.tw/recipes/1'));
  assertEquals(s.stored.length, 0);
  assertEquals(s.fetched.includes(img), false);
  assertEquals(s.upserts[0]!.thumbnailUrl, img);
});

Deno.test('其他網站：讀 OpenGraph，依 og:type 判斷 article', async () => {
  const s = setup({
    'https://icook.tw/recipes/1?a=1': html('<meta property="og:title" content="滷肉飯"><meta property="og:type" content="article"><meta property="og:site_name" content="愛料理">'),
  });
  await handleLink(s.deps, body('https://icook.tw/recipes/1/?utm_source=x&a=1'));
  assertEquals(s.upserts[0]!.key, 'web:icook.tw/recipes/1?a=1');
  assertEquals(s.upserts[0]!.kind, 'article');
  assertEquals(s.upserts[0]!.fetchStatus, 'partial');
  assertEquals(s.upserts[0]!.siteName, '愛料理');
});

Deno.test('抓不到不是錯誤：回 failed 的卡片', async () => {
  const s = setup(); // 全部 404
  const r = await handleLink(s.deps, body('https://example.com/a'));
  assertEquals(r.status, 200);
  assertEquals(s.upserts[0]!.fetchStatus, 'failed');
  assertEquals(s.upserts[0]!.domain, 'example.com');
});

Deno.test('SSRF：內部網址抓不到、不會去連，仍回 failed 的卡片', async () => {
  const s = setup();
  for (const u of ['http://127.0.0.1/a', 'http://169.254.169.254/latest', 'http://localhost/a', 'https://example.com:8443/a']) {
    const r = await handleLink(s.deps, body(u));
    assertEquals(r.status, 200, u);
  }
  assertEquals(s.fetched, []);
  assertEquals(s.upserts.every((u) => u.fetchStatus === 'failed'), true);
});

Deno.test('非 HTML 的內容不讀', async () => {
  const s = setup({ 'https://example.com/a.pdf': () => new Response('%PDF', { headers: { 'content-type': 'application/pdf' } }) });
  await handleLink(s.deps, body('https://example.com/a.pdf'));
  assertEquals(s.upserts[0]!.fetchStatus, 'failed');
});

Deno.test('短網址：先轉址再解析鍵值', async () => {
  const final = 'https://www.tiktok.com/@a/video/999?_r=1';
  const s = setup({
    'https://vm.tiktok.com/ZMabc/': () => new Response(null, { status: 302, headers: { location: final } }),
    [final]: () => new Response('', { status: 200 }),
    ['https://www.tiktok.com/oembed?url=' + encodeURIComponent('https://www.tiktok.com/@a/video/999')]: json({ title: 'T', thumbnail_url: 'https://x.com/a.jpg' }),
  });
  await handleLink(s.deps, body('https://vm.tiktok.com/ZMabc/'));
  assertEquals(s.upserts[0]!.key, 'tiktok:999');
});

Deno.test('短網址轉到內部網址：invalid_url，不會去連', async () => {
  const s = setup({ 'https://vm.tiktok.com/ZMabc/': () => new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/' } }) });
  assertEquals(await handleLink(s.deps, body('https://vm.tiktok.com/ZMabc/')), { status: 400, error: 'invalid_url' });
  assertEquals(s.fetched, ['https://vm.tiktok.com/ZMabc/']);
});

Deno.test('短網址轉到不認得的頁面：當一般網址', async () => {
  const s = setup({
    'https://xhslink.com/a/AbC': () => new Response(null, { status: 307, headers: { location: 'http://www.xiaohongshu.com/login?x=1' } }),
  });
  await handleLink(s.deps, body('https://xhslink.com/a/AbC'));
  assertEquals(s.upserts[0]!.key, 'web:xiaohongshu.com/login?x=1');
  assertEquals(s.upserts[0]!.kind, 'post');
});

Deno.test('快取：30 天內抓過就直接回；抓失敗的 1 小時內不重抓，之後重抓', async () => {
  const s = setup();
  const base = { key: 'web:example.com/a', url: 'https://example.com/a', kind: 'link', title: 'T', thumbnailUrl: null, siteName: null, domain: 'example.com', embeddable: false, fetchStatus: 'ok' } as const;
  s.cache.row = fakeRow(base, new Date(NOW - 29 * 86400_000).toISOString());
  await handleLink(s.deps, body('https://example.com/a'));
  assertEquals(s.upserts.length, 0);
  assertEquals(s.fetched.length, 0);

  s.cache.row = fakeRow(base, new Date(NOW - 31 * 86400_000).toISOString());
  await handleLink(s.deps, body('https://example.com/a'));
  assertEquals(s.upserts.length, 1);

  s.upserts.length = 0;
  s.cache.row = fakeRow({ ...base, fetchStatus: 'failed' }, new Date(NOW - 10 * 60_000).toISOString());
  await handleLink(s.deps, body('https://example.com/a'));
  assertEquals(s.upserts.length, 0);
  s.cache.row = fakeRow({ ...base, fetchStatus: 'failed' }, new Date(NOW - 2 * 3600_000).toISOString());
  await handleLink(s.deps, body('https://example.com/a'));
  assertEquals(s.upserts.length, 1);
});

Deno.test('資料庫出錯回 500', async () => {
  const s = setup();
  s.deps.find = () => Promise.reject(new Error('db'));
  assertEquals(await handleLink(s.deps, body('https://example.com/a')), { status: 500, error: 'server_error' });
});

Deno.test('upsert_ancestor 的參數：空值是 null、不是 undefined，九個參數都在', () => {
  const args = upsertAncestorArgs({
    key: 'web:example.com',
    url: 'https://example.com',
    kind: 'link',
    title: null,
    thumbnailUrl: null,
    siteName: null,
    domain: 'example.com',
    embeddable: false,
    fetchStatus: 'failed',
  });
  assertEquals(Object.keys(args).sort(), [
    'p_domain', 'p_embeddable', 'p_fetch_status', 'p_key', 'p_kind',
    'p_site_name', 'p_thumbnail_url', 'p_title', 'p_url',
  ]);
  assertEquals(args.p_title, null);
  assertEquals(args.p_thumbnail_url, null);
  assertEquals(args.p_site_name, null);
});

Deno.test('重抓舊資料：用現在的規則抓，寫回原本的鍵值', async () => {
  const s = setup({ 'https://www.facebook.com/watch/?v=1': fbPage(), [FB_IMG]: image(100) });
  const status = await refreshAncestor({ key: 'web:facebook.com/reel/1?fs=e', url: 'https://www.facebook.com/reel/1?fs=e' }, s.deps);
  assertEquals(status, 'ok');
  assertEquals(s.upserts[0]!.key, 'web:facebook.com/reel/1?fs=e');
  assertEquals(s.upserts[0]!.url, 'https://www.facebook.com/watch/?v=1');
  assertEquals(s.upserts[0]!.kind, 'video');
  assertEquals(s.upserts[0]!.title, '牛肉湯');
  assertEquals(s.stored.length, 1);
  assertEquals(await refreshAncestor({ key: 'x', url: 'not a url' }, s.deps), null);
});
