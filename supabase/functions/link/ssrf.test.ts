import { assertEquals, assertRejects } from 'jsr:@std/assert@1';
import { assertSafeUrl, BlockedError, isPublicAddress, MAX_REDIRECTS, readLimited, safeFetch, type FetchDeps } from './ssrf.ts';

const PUBLIC = () => Promise.resolve(['93.184.216.34']);

Deno.test('IPv4：內部與保留位址都擋', () => {
  for (const a of [
    '0.0.0.0', '10.1.2.3', '127.0.0.1', '127.255.255.254', '169.254.169.254', '172.16.0.1', '172.31.255.255', '192.168.1.1',
    '100.64.0.1', '192.0.0.1', '192.0.2.1', '198.18.0.1', '198.51.100.1', '203.0.113.1', '224.0.0.1', '240.0.0.1', '255.255.255.255',
  ]) assertEquals(isPublicAddress(a), false, a);
  for (const a of ['8.8.8.8', '93.184.216.34', '172.15.0.1', '172.32.0.1', '1.1.1.1']) assertEquals(isPublicAddress(a), true, a);
});

Deno.test('IPv6：回送、私有、link-local、多播、內嵌 IPv4 都擋', () => {
  for (const a of [
    '::', '::1', 'fe80::1', 'fc00::1', 'fd12:3456::1', 'ff02::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:10.0.0.1',
    '64:ff9b::7f00:1', '2002:7f00:1::', '2001:db8::1', '2001::1', 'fec0::1', '::127.0.0.1',
  ]) assertEquals(isPublicAddress(a), false, a);
  for (const a of ['2606:4700:4700::1111', '2a00:1450:4001:81b::200e']) assertEquals(isPublicAddress(a), true, a);
  assertEquals(isPublicAddress('not-an-ip'), false);
});

Deno.test('assertSafeUrl：協定、埠、帳密、內部網址', async () => {
  const bad = [
    'ftp://example.com/', 'file:///etc/passwd', 'https://user:pw@example.com/', 'http://example.com:8080/', 'https://example.com:22/',
    'http://127.0.0.1/', 'http://localhost/', 'http://foo.localhost/', 'http://[::1]/', 'http://[::ffff:7f00:1]/', 'http://169.254.169.254/latest/meta-data/',
    'http://2130706433/', 'http://0x7f.1/', 'http://0177.0.0.1/', 'http://intranet/', 'http://printer.local/', 'not a url',
  ];
  for (const u of bad) await assertRejects(() => assertSafeUrl(u, PUBLIC), BlockedError, undefined, u);
  await assertSafeUrl('https://example.com/a', PUBLIC);
  await assertSafeUrl('http://example.com:80/a', PUBLIC);
  await assertSafeUrl('https://example.com:443/a', PUBLIC);
  await assertSafeUrl('http://8.8.8.8/', PUBLIC);
  await assertSafeUrl('https://[2606:4700:4700::1111]/', PUBLIC);
});

Deno.test('assertSafeUrl：網域解析到內部位址（任何一個）就擋，解析不到也擋', async () => {
  await assertRejects(() => assertSafeUrl('https://evil.example.com/', () => Promise.resolve(['10.0.0.5'])), BlockedError);
  await assertRejects(() => assertSafeUrl('https://evil.example.com/', () => Promise.resolve(['93.184.216.34', '127.0.0.1'])), BlockedError);
  await assertRejects(() => assertSafeUrl('https://evil.example.com/', () => Promise.resolve(['::1'])), BlockedError);
  await assertRejects(() => assertSafeUrl('https://evil.example.com/', () => Promise.resolve([])), BlockedError);
});

function depsFor(routes: Record<string, () => Response>, seen: string[] = []): FetchDeps {
  return {
    resolve: (h) => Promise.resolve(h === 'internal.example.net' ? ['10.0.0.1'] : ['93.184.216.34']),
    fetch: (u) => {
      seen.push(u);
      const r = routes[u];
      return Promise.resolve(r ? r() : new Response('nope', { status: 404 }));
    },
  };
}
const redirect = (to: string) => () => new Response(null, { status: 302, headers: { location: to } });

Deno.test('safeFetch：跟著轉址（含相對路徑）並回傳最後的網址', async () => {
  const d = depsFor({
    'https://a.example.com/': redirect('https://b.example.com/x'),
    'https://b.example.com/x': redirect('/y'),
    'https://b.example.com/y': () => new Response('ok'),
  });
  const r = await safeFetch('https://a.example.com/', d, AbortSignal.timeout(1000));
  assertEquals(r.finalUrl, 'https://b.example.com/y');
  assertEquals(await r.response.text(), 'ok');
});

Deno.test('safeFetch：最多 5 跳', async () => {
  const routes: Record<string, () => Response> = {};
  for (let i = 0; i <= MAX_REDIRECTS + 1; i++) routes[`https://h${i}.example.com/`] = redirect(`https://h${i + 1}.example.com/`);
  await assertRejects(() => safeFetch('https://h0.example.com/', depsFor(routes), AbortSignal.timeout(1000)), BlockedError, 'too_many_redirects');
  // 剛好 5 跳可以
  const ok5: Record<string, () => Response> = { [`https://h${MAX_REDIRECTS}.example.com/`]: () => new Response('ok') };
  for (let i = 0; i < MAX_REDIRECTS; i++) ok5[`https://h${i}.example.com/`] = redirect(`https://h${i + 1}.example.com/`);
  const r = await safeFetch('https://h0.example.com/', depsFor(ok5), AbortSignal.timeout(1000));
  await r.response.body?.cancel();
});

Deno.test('safeFetch：每一跳重新檢查（轉到內部網址、內部網域、非 http 都擋，而且不會真的去連）', async () => {
  for (const to of ['http://127.0.0.1/admin', 'http://169.254.169.254/', 'https://internal.example.net/', 'file:///etc/passwd', 'http://example.com:8080/']) {
    const seen: string[] = [];
    const d = depsFor({ 'https://a.example.com/': redirect(to) }, seen);
    await assertRejects(() => safeFetch('https://a.example.com/', d, AbortSignal.timeout(1000)), BlockedError, undefined, to);
    assertEquals(seen, ['https://a.example.com/'], `不該連 ${to}`);
  }
});

Deno.test('safeFetch：逾時就中止', async () => {
  const d: FetchDeps = {
    resolve: PUBLIC,
    fetch: (_u, init) => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))),
  };
  await assertRejects(() => safeFetch('https://slow.example.com/', d, AbortSignal.timeout(20)));
});

Deno.test('readLimited：超過上限就截斷、遇到停止標記就提早停', async () => {
  const big = new Response(new Uint8Array(5000).fill(65));
  assertEquals((await readLimited(big, 1000)).length, 1000);
  const enc = new TextEncoder();
  const chunks = ['<html><head><title>a</title>', '</he', 'ad><body>', ...Array(50).fill('x'.repeat(1000))];
  let pulled = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(c) {
      const next = chunks[pulled++];
      if (next === undefined) c.close();
      else c.enqueue(enc.encode(next));
    },
  });
  const bytes = await readLimited(new Response(stream), 2 * 1024 * 1024, /<\/head>/i);
  assertEquals(new TextDecoder().decode(bytes).includes('</head>'), true);
  assertEquals(pulled <= 5, true); // 讀到 </head> 就不再往下讀
});
