import { assertEquals, assertNotEquals } from 'jsr:@std/assert@1';
import { handleShare, PHOTO_URL_TTL_SECONDS, type CookRow, type OgRow, type ShareDeps } from './handle.ts';
import { clientNetwork, sourceHash } from './source.ts';

const TOKEN = 'AbCdEfGhIjKlMnOpQrSt_-';
const COOK: CookRow = {
  title: '三杯雞', subtitle: null, cooked_on: '2026-12-20', body: '這次少放糖', author_name: '小美',
  author_avatar_path: 'users/u1/avatar/a1.webp',
  photos: [{ path: 'users/u1/p1_feed.webp', width: 800, height: 1000 }, { path: 'users/u1/p2_feed.webp', width: 800, height: 1000 }],
  references: [{ url: 'https://e.com/x', kind: 'video', title: 'T', thumbnail_url: null, site_name: null, domain: 'e.com', embeddable: false }],
  continues_friend: true, reactor_count: 5, comment_count: 3,
};
const OG: OgRow = { title: '三杯雞', subtitle: null, body: '- 少放糖', author_name: '小美', image_id: 'i1', image_path: 'u1/i1.jpg' };

function deps(over: Partial<ShareDeps> = {}): ShareDeps {
  return {
    cook: (t) => Promise.resolve(t === TOKEN ? COOK : null),
    og: (t) => Promise.resolve(t === TOKEN ? OG : null),
    sign: (paths) => Promise.resolve(Object.fromEntries(paths.map((p, i) => [p, `https://signed/${i}`]))),
    downloadPreview: () => Promise.resolve(new Blob(['jpeg'])),
    sourceHash: () => Promise.resolve('hash'),
    join: (t) => Promise.resolve(t === TOKEN ? 'ok' : 'not_found'),
    ...over,
  };
}
const post = (body: unknown) => new Request('http://x/share', { method: 'POST', body: JSON.stringify(body) });

Deno.test('view：只回白名單欄位，路徑換成一小時的簽名網址', async () => {
  let ttl = 0;
  const res = await handleShare(post({ action: 'view', token: TOKEN }), deps({
    sign: (paths, t) => { ttl = t; return deps().sign(paths, t); },
    // 資料庫多給的欄位不會跟著出去
    cook: () => Promise.resolve({ ...COOK, cook_id: 'secret', user_id: 'secret' } as CookRow),
  }));
  assertEquals(res.status, 200);
  assertEquals(res.headers.get('cache-control'), 'private, no-store');
  assertEquals(ttl, PHOTO_URL_TTL_SECONDS);
  assertEquals(ttl, 3600);
  assertEquals(await res.json(), {
    title: '三杯雞', subtitle: null, cookedOn: '2026-12-20', body: '這次少放糖', authorName: '小美',
    authorAvatarUrl: 'https://signed/2',
    photos: [{ url: 'https://signed/0', width: 800, height: 1000 }, { url: 'https://signed/1', width: 800, height: 1000 }],
    references: [{ url: 'https://e.com/x', kind: 'video', title: 'T', thumbnailUrl: null, siteName: null, domain: 'e.com', embeddable: false }],
    continuesFriend: true, reactorCount: 5, commentCount: 3,
  });
});

Deno.test('view：簽不出來的照片不放，不送路徑', async () => {
  const res = await handleShare(post({ action: 'view', token: TOKEN }), deps({ sign: () => Promise.resolve({}) }));
  const body = await res.json();
  assertEquals(body.photos, []);
  assertEquals(body.authorAvatarUrl, null);
  assertEquals(JSON.stringify(body).includes('users/'), false);
});

Deno.test('og：標題、說明、預覽圖的 ID，不含路徑', async () => {
  const res = await handleShare(post({ action: 'og', token: TOKEN }), deps());
  assertEquals(await res.json(), { title: '小美做的三杯雞', description: '少放糖', imageAlt: '三杯雞', imageId: 'i1' });
});

Deno.test('image：回 JPEG，不給快取', async () => {
  const res = await handleShare(post({ action: 'image', token: TOKEN }), deps());
  assertEquals(res.status, 200);
  assertEquals(res.headers.get('content-type'), 'image/jpeg');
  assertEquals(res.headers.get('cache-control'), 'private, no-store');
  assertEquals(await res.text(), 'jpeg');
});

Deno.test('不存在、停止、格式不對、沒有圖：回應完全一樣', async () => {
  const gone = 'x'.repeat(22);
  const noImage = { og: () => Promise.resolve({ ...OG, image_id: null, image_path: null }) };
  const responses = [
    ...await Promise.all(['view', 'og', 'image'].flatMap((action) =>
      [gone, 'short', undefined, 5].map((token) => handleShare(post({ action, token }), deps())))),
    await handleShare(post({ action: 'image', token: TOKEN }), deps(noImage)),
    await handleShare(post({ action: 'image', token: TOKEN }), deps({ downloadPreview: () => Promise.resolve(null) })),
  ];
  for (const res of responses) {
    assertEquals(res.status, 404);
    assertEquals(await res.json(), { error: 'not_found' });
  }
});

Deno.test('動作不認得、不是 JSON、不是 POST', async () => {
  assertEquals((await handleShare(post({ action: 'join', token: TOKEN }), deps())).status, 400);
  assertEquals((await handleShare(post(null), deps())).status, 400);
  assertEquals((await handleShare(new Request('http://x', { method: 'POST', body: '{' }), deps())).status, 400);
  assertEquals((await handleShare(new Request('http://x'), deps())).status, 405);
  assertEquals((await handleShare(new Request('http://x', { method: 'OPTIONS' }), deps())).status, 204);
});

Deno.test('資料庫出錯回 server_error，不當成連結失效', async () => {
  const original = console.error;
  const logs: string[] = [];
  console.error = (...args: unknown[]) => { logs.push(args.join(' ')); };
  try {
    const res = await handleShare(post({ action: 'view', token: TOKEN }), deps({ cook: () => Promise.reject(new Error('public_cook 500')) }));
    assertEquals(res.status, 500);
    assertEquals(await res.json(), { error: 'server_error' });
  } finally {
    console.error = original;
  }
  assertEquals(logs.some((l) => l.includes(TOKEN)), false);
});

Deno.test('join：名字整理過才送進資料庫，回應不帶名字', async () => {
  const sent: string[][] = [];
  const res = await handleShare(post({ action: 'join', token: TOKEN, name: ' 阿\u202E明\n  同學 ' }), deps({
    join: (token, name, source) => {
      sent.push([token, name, source]);
      return Promise.resolve('ok');
    },
  }));
  assertEquals(res.status, 200);
  assertEquals(await res.json(), { ok: true });
  assertEquals(sent, [[TOKEN, '阿明 同學', 'hash']]);
});

Deno.test('join：空白、超過 20 字不送；限速回 429；看不到回 not_found', async () => {
  let calls = 0;
  const counting = deps({ join: () => { calls += 1; return Promise.resolve('limited'); } });
  for (const name of ['   ', '名'.repeat(21), 5, undefined]) {
    assertEquals((await handleShare(post({ action: 'join', token: TOKEN, name }), counting)).status, 400);
  }
  assertEquals(calls, 0);
  const limited = await handleShare(post({ action: 'join', token: TOKEN, name: '名'.repeat(20) }), counting);
  assertEquals(limited.status, 429);
  assertEquals(await limited.json(), { error: 'limited' });
  const gone = await handleShare(post({ action: 'join', token: 'x'.repeat(22), name: '阿明' }), deps());
  assertEquals(gone.status, 404);
  assertEquals(await gone.json(), { error: 'not_found' });
});

Deno.test('限速的來源：優先用 Cloudflare 給的位址，IPv6 只看前 64 位元，雜湊裡沒有位址', async () => {
  assertEquals(clientNetwork(new Headers({ 'cf-connecting-ip': '1.2.3.4', 'x-forwarded-for': '9.9.9.9' })), '1.2.3.4');
  assertEquals(clientNetwork(new Headers({ 'x-forwarded-for': '1.2.3.4, 10.0.0.1' })), '1.2.3.4');
  assertEquals(clientNetwork(new Headers({ 'cf-connecting-ip': '2001:db8:1:2:aaaa::1' })), '2001:db8:1:2');
  assertEquals(clientNetwork(new Headers({ 'cf-connecting-ip': '2001:0DB8:1:2::9' })), '2001:db8:1:2');
  assertEquals(clientNetwork(new Headers({ 'cf-connecting-ip': '2001:db8::1' })), '2001:db8:0:0');
  assertEquals(clientNetwork(new Headers({ 'x-forwarded-for': '::ffff:1.2.3.4' })), '1.2.3.4');
  assertEquals(clientNetwork(new Headers()), 'unknown');
  const headers = new Headers({ 'cf-connecting-ip': '1.2.3.4' });
  const hash = await sourceHash(headers, 'secret');
  assertEquals(hash, await sourceHash(headers, 'secret'));
  assertNotEquals(hash, await sourceHash(headers, 'other'));
  assertEquals(/^[0-9a-f]{64}$/.test(hash), true);
});
