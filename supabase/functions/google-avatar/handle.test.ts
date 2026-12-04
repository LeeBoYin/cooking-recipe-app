import { assert, assertEquals, assertRejects } from 'jsr:@std/assert@1';
import {
  downloadAvatar,
  downloadUrl,
  FetchError,
  handleGoogleAvatar,
  isAllowedUrl,
  MAX_BYTES,
  pickAvatarUrl,
  webpSize,
  type AvatarDeps,
} from './handle.ts';

// 組一個只有檔頭的 WebP（大小不重要，尺寸欄位要對）
function makeWebp(kind: 'VP8L' | 'VP8 ' | 'VP8X', w: number, h: number, total = 64): Uint8Array {
  const b = new Uint8Array(Math.max(total, 40));
  const put = (o: number, s: string) => [...s].forEach((c, i) => (b[o + i] = c.charCodeAt(0)));
  put(0, 'RIFF');
  put(8, 'WEBP');
  put(12, kind);
  if (kind === 'VP8L') {
    b[20] = 0x2f;
    const bits = (w - 1) | ((h - 1) << 14);
    b[21] = bits & 0xff;
    b[22] = (bits >> 8) & 0xff;
    b[23] = (bits >> 16) & 0xff;
    b[24] = (bits >> 24) & 0xff;
  } else if (kind === 'VP8 ') {
    b[23] = 0x9d;
    b[24] = 0x01;
    b[25] = 0x2a;
    b[26] = w & 0xff;
    b[27] = w >> 8;
    b[28] = h & 0xff;
    b[29] = h >> 8;
  } else {
    b[24] = (w - 1) & 0xff;
    b[25] = ((w - 1) >> 8) & 0xff;
    b[26] = ((w - 1) >> 16) & 0xff;
    b[27] = (h - 1) & 0xff;
    b[28] = ((h - 1) >> 8) & 0xff;
    b[29] = ((h - 1) >> 16) & 0xff;
  }
  return b;
}

const GOOD = makeWebp('VP8L', 400, 400);
const URL_OK = 'https://lh3.googleusercontent.com/a/AAcHTtd=s96-c';

function webpResponse(bytes: Uint8Array, headers: Record<string, string> = {}): Response {
  return new Response(bytes as BodyInit, { status: 200, headers: { 'content-type': 'image/webp', ...headers } });
}
const fetchOf = (fn: (url: string) => Response | Promise<Response>) => ({ fetch: (u: string) => Promise.resolve(fn(u)) });

Deno.test('網域：只收 https 的 *.googleusercontent.com', () => {
  for (const u of [
    'https://lh3.googleusercontent.com/a/x',
    'https://lh6.googleusercontent.com/a/x',
    'https://a.b.googleusercontent.com/x',
    'https://lh3.googleusercontent.com:443/x',
  ]) assert(isAllowedUrl(new URL(u)), u);
  for (const u of [
    'http://lh3.googleusercontent.com/x',
    'https://googleusercontent.com/x',
    'https://evil.com/x',
    'https://lh3.googleusercontent.com.evil.com/x',
    'https://evil.com/.googleusercontent.com/',
    'https://evil.com/?lh3.googleusercontent.com',
    'https://notgoogleusercontent.com/x',
    'https://lh3.googleusercontent.com@evil.com/x',
    'https://user:pw@lh3.googleusercontent.com/x',
    'https://lh3.googleusercontent.com:8443/x',
    'https://lh3.googleusercontent.com./x',
    'https://127.0.0.1/x',
    'https://[::1]/x',
    'ftp://lh3.googleusercontent.com/x',
    'file:///etc/passwd',
  ]) assertEquals(isAllowedUrl(new URL(u)), false, u);
});

Deno.test('downloadUrl：尺寸參數換成 400 正方形 WebP；不合規的網址回 null', () => {
  assertEquals(downloadUrl(URL_OK)?.toString(), 'https://lh3.googleusercontent.com/a/AAcHTtd=s400-c-rw');
  assertEquals(downloadUrl('https://lh3.googleusercontent.com/a/AAcHTtd')?.toString(), 'https://lh3.googleusercontent.com/a/AAcHTtd=s400-c-rw');
  assertEquals(downloadUrl('https://lh3.googleusercontent.com/a/x=s96-c?x=1#y')?.search, '');
  assertEquals(downloadUrl('https://evil.com/a=s96-c'), null);
  assertEquals(downloadUrl('not a url'), null);
});

Deno.test('pickAvatarUrl：先看 Google 身分，再看使用者資料', () => {
  assertEquals(pickAvatarUrl({ identities: [{ provider: 'google', identity_data: { avatar_url: 'A' } }], user_metadata: { avatar_url: 'B' } }), 'A');
  assertEquals(pickAvatarUrl({ identities: [{ provider: 'google', identity_data: { picture: 'P' } }] }), 'P');
  assertEquals(pickAvatarUrl({ identities: [{ provider: 'email', identity_data: { avatar_url: 'X' } }], user_metadata: { picture: 'M' } }), 'M');
  assertEquals(pickAvatarUrl({ user_metadata: { avatar_url: 123 } }), null);
  assertEquals(pickAvatarUrl({}), null);
});

Deno.test('webpSize：三種格式的尺寸', () => {
  assertEquals(webpSize(makeWebp('VP8L', 400, 400)), { width: 400, height: 400 });
  assertEquals(webpSize(makeWebp('VP8L', 123, 321)), { width: 123, height: 321 });
  assertEquals(webpSize(makeWebp('VP8 ', 400, 400)), { width: 400, height: 400 });
  assertEquals(webpSize(makeWebp('VP8X', 400, 300)), { width: 400, height: 300 });
  assertEquals(webpSize(new TextEncoder().encode('<html>not an image at all, just text........</html>')), null);
  assertEquals(webpSize(new Uint8Array(10)), null);
});

Deno.test('下載成功：回傳 WebP 檔案，網址換成 400 正方形 WebP', async () => {
  let asked = '';
  const bytes = await downloadAvatar(URL_OK, fetchOf((u) => ((asked = u), webpResponse(GOOD))));
  assertEquals(bytes.length, GOOD.length);
  assertEquals(asked, 'https://lh3.googleusercontent.com/a/AAcHTtd=s400-c-rw');
});

Deno.test('拒絕非 Google 網域：不發出任何請求', async () => {
  let called = 0;
  const deps = fetchOf(() => (called++, webpResponse(GOOD)));
  for (const u of ['https://evil.com/a.webp', 'http://lh3.googleusercontent.com/a', 'https://lh3.googleusercontent.com.evil.com/a', 'https://169.254.169.254/latest', 'nope']) {
    const e = await assertRejects(() => downloadAvatar(u, deps), FetchError);
    assertEquals(e.reason, 'blocked', u);
  }
  assertEquals(called, 0);
});

Deno.test('轉址：留在 Google 網域可以跟，跳到別的網域拒絕，太多次拒絕', async () => {
  let n = 0;
  const ok = await downloadAvatar(
    URL_OK,
    fetchOf(() => (n++ === 0 ? new Response(null, { status: 302, headers: { location: 'https://lh4.googleusercontent.com/b' } }) : webpResponse(GOOD))),
  );
  assertEquals(ok.length, GOOD.length);

  for (const loc of ['https://evil.com/x', 'http://lh3.googleusercontent.com/x', '//evil.com/x', 'https://lh3.googleusercontent.com.evil.com/x']) {
    const e = await assertRejects(
      () => downloadAvatar(URL_OK, fetchOf(() => new Response(null, { status: 302, headers: { location: loc } }))),
      FetchError,
    );
    assertEquals(e.reason, 'blocked', loc);
  }

  const e = await assertRejects(
    () => downloadAvatar(URL_OK, fetchOf(() => new Response(null, { status: 302, headers: { location: 'https://lh3.googleusercontent.com/loop' } }))),
    FetchError,
  );
  assertEquals(e.reason, 'blocked');
});

Deno.test('逾時：卡住的連線在時限到了就中止', async () => {
  const hang = {
    fetch: (_u: string, init: { signal: AbortSignal }) =>
      new Promise<Response>((_res, rej) => init.signal.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError')))),
  };
  const e = await assertRejects(() => downloadAvatar(URL_OK, hang, 30), FetchError);
  assertEquals(e.reason, 'timeout');
});

Deno.test('逾時：標頭回來了但內容傳到一半卡住', async () => {
  const stall = {
    fetch: (_u: string, init: { signal: AbortSignal }) => {
      const body = new ReadableStream<Uint8Array>({
        start(c) {
          c.enqueue(GOOD.slice(0, 20));
          init.signal.addEventListener('abort', () => c.error(new DOMException('aborted', 'AbortError')));
        },
      });
      return Promise.resolve(new Response(body, { status: 200, headers: { 'content-type': 'image/webp' } }));
    },
  };
  const e = await assertRejects(() => downloadAvatar(URL_OK, stall, 30), FetchError);
  assertEquals(e.reason, 'timeout');
});

Deno.test('太大的檔案：標頭宣告超過上限、或實際內容超過上限都拒絕', async () => {
  const big = new Uint8Array(MAX_BYTES + 1);
  big.set(GOOD.slice(0, 40));
  let e = await assertRejects(() => downloadAvatar(URL_OK, fetchOf(() => webpResponse(big))), FetchError);
  assertEquals(e.reason, 'too_large');

  // 標頭謊報很小，實際內容很大：串流讀到上限就停
  const liar = fetchOf(() => {
    const r = webpResponse(big);
    return new Response(r.body, { status: 200, headers: { 'content-type': 'image/webp', 'content-length': '100' } });
  });
  e = await assertRejects(() => downloadAvatar(URL_OK, liar), FetchError);
  assertEquals(e.reason, 'too_large');

  e = await assertRejects(
    () => downloadAvatar(URL_OK, fetchOf(() => webpResponse(GOOD, { 'content-length': String(MAX_BYTES + 1) }))),
    FetchError,
  );
  assertEquals(e.reason, 'too_large');
});

Deno.test('content-type 不是 WebP、狀態不是 200、內容不是正方形 WebP 都拒絕', async () => {
  let e = await assertRejects(
    () => downloadAvatar(URL_OK, fetchOf(() => new Response(GOOD as BodyInit, { status: 200, headers: { 'content-type': 'text/html' } }))),
    FetchError,
  );
  assertEquals(e.reason, 'bad_type');
  e = await assertRejects(() => downloadAvatar(URL_OK, fetchOf(() => new Response(null, { status: 404 }))), FetchError);
  assertEquals(e.reason, 'bad_status');
  e = await assertRejects(() => downloadAvatar(URL_OK, fetchOf(() => webpResponse(new TextEncoder().encode('<html>'.repeat(20))))), FetchError);
  assertEquals(e.reason, 'bad_image');
  e = await assertRejects(() => downloadAvatar(URL_OK, fetchOf(() => webpResponse(makeWebp('VP8L', 400, 300)))), FetchError);
  assertEquals(e.reason, 'bad_image');
  e = await assertRejects(() => downloadAvatar(URL_OK, fetchOf(() => webpResponse(makeWebp('VP8L', 16, 16)))), FetchError);
  assertEquals(e.reason, 'bad_image');
  e = await assertRejects(() => downloadAvatar(URL_OK, fetchOf(() => webpResponse(makeWebp('VP8L', 800, 800)))), FetchError);
  assertEquals(e.reason, 'bad_image');
});

function deps(over: Partial<AvatarDeps> = {}) {
  const calls = { upload: [] as string[], setAvatar: [] as string[], removed: [] as string[] };
  const d: AvatarDeps = {
    fetch: () => Promise.resolve(webpResponse(GOOD)),
    newId: () => '019a9f00-0000-7000-8000-000000000001',
    canImport: () => Promise.resolve(true),
    upload: (p) => (calls.upload.push(p), Promise.resolve()),
    setAvatar: (id) => (calls.setAvatar.push(id), Promise.resolve()),
    removeFile: (p) => (calls.removed.push(p), Promise.resolve()),
    ...over,
  };
  return { d, calls };
}
const USER = { id: 'u1', identities: [{ provider: 'google', identity_data: { avatar_url: URL_OK } }] };

Deno.test('流程：成功時上傳到自己的大頭貼路徑並建立資料列', async () => {
  const { d, calls } = deps();
  assertEquals(await handleGoogleAvatar(USER, d), { status: 200, result: 'imported' });
  assertEquals(calls.upload, ['users/u1/avatar/019a9f00-0000-7000-8000-000000000001.webp']);
  assertEquals(calls.setAvatar, ['019a9f00-0000-7000-8000-000000000001']);
});

Deno.test('流程：沒登入回 401；不能補（已有大頭貼或不是新帳號）、沒有網址都略過', async () => {
  assertEquals(await handleGoogleAvatar(null, deps().d), { status: 401, error: 'unauthorized' });
  const a = deps({ canImport: () => Promise.resolve(false) });
  assertEquals(await handleGoogleAvatar(USER, a.d), { status: 200, result: 'skipped' });
  assertEquals(a.calls.upload, []);
  const b = deps();
  assertEquals(await handleGoogleAvatar({ id: 'u1' }, b.d), { status: 200, result: 'skipped' });
});

Deno.test('流程：下載失敗不上傳、不報錯；建立資料列失敗要把檔案刪掉', async () => {
  const a = deps({ fetch: () => Promise.resolve(new Response(null, { status: 500 })) });
  assertEquals(await handleGoogleAvatar(USER, a.d), { status: 200, result: 'failed' });
  assertEquals(a.calls.upload, []);

  const b = deps({ setAvatar: () => Promise.reject(new Error('x')) });
  assertEquals(await handleGoogleAvatar(USER, b.d), { status: 200, result: 'failed' });
  assertEquals(b.calls.removed, b.calls.upload);

  const c = deps({ canImport: () => Promise.reject(new Error('db')) });
  assertEquals(await handleGoogleAvatar(USER, c.d), { status: 200, result: 'failed' });

  const evil = deps();
  assertEquals(await handleGoogleAvatar({ id: 'u1', user_metadata: { picture: 'https://evil.com/a.webp' } }, evil.d), { status: 200, result: 'failed' });
  assertEquals(evil.calls.upload, []);
});
