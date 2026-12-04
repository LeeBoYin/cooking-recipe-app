import { assert, assertEquals } from 'jsr:@std/assert@1';
import { b64urlDecode, b64urlEncode, encryptPayload, sendPush, vapidAuthorization } from './webpush.ts';

const ab = (u: Uint8Array) => u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer;

async function newClient() {
  const kp = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair;
  const p256dh = b64urlEncode(new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey)));
  const auth = b64urlEncode(crypto.getRandomValues(new Uint8Array(16)));
  return { kp, p256dh, auth };
}

// 收訊息那一端的解密（RFC 8291 第 3.4 節），獨立於送訊息的程式寫一次，確認兩邊對得上
async function decrypt(body: Uint8Array, client: Awaited<ReturnType<typeof newClient>>): Promise<string> {
  const enc = new TextEncoder();
  const salt = body.slice(0, 16);
  const idLen = body[20];
  const asPublic = body.slice(21, 21 + idLen);
  const cipher = body.slice(21 + idLen);
  const uaPublic = b64urlDecode(client.p256dh);
  const asKey = await crypto.subtle.importKey('raw', ab(asPublic), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: asKey }, client.kp.privateKey, 256));
  const derive = async (s: Uint8Array, ikm: Uint8Array, info: Uint8Array, n: number) =>
    new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: ab(s), info: ab(info) }, await crypto.subtle.importKey('raw', ab(ikm), 'HKDF', false, ['deriveBits']), n * 8));
  const cat = (...p: Uint8Array[]) => Uint8Array.from(p.flatMap((x) => [...x]));
  const ikm = await derive(b64urlDecode(client.auth), shared, cat(enc.encode('WebPush: info\0'), uaPublic, asPublic), 32);
  const cek = await derive(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await derive(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: ab(nonce) }, await crypto.subtle.importKey('raw', ab(cek), 'AES-GCM', false, ['decrypt']), ab(cipher)));
  assertEquals(plain[plain.length - 1], 2);
  return new TextDecoder().decode(plain.slice(0, -1));
}

async function newVapid() {
  const kp = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
  const jwk = await crypto.subtle.exportKey('jwk', kp.privateKey);
  const publicKey = b64urlEncode(new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey)));
  return { keys: { publicKey, privateKey: jwk.d!, subject: 'https://example.test' }, verify: kp.publicKey };
}

Deno.test('加密後收的那一端解得開（含中文）', async () => {
  const client = await newClient();
  const text = JSON.stringify({ title: '煮啥', body: '小明想做你的紅燒肉' });
  const body = await encryptPayload(new TextEncoder().encode(text), client);
  assertEquals(await decrypt(body, client), text);
  assertEquals(new DataView(body.buffer).getUint32(16), 4096);
});

Deno.test('太長的訊息不送', async () => {
  const client = await newClient();
  let threw = false;
  try {
    await encryptPayload(new Uint8Array(4000), client);
  } catch {
    threw = true;
  }
  assert(threw);
});

Deno.test('VAPID 的簽章驗得過，aud 只有來源', async () => {
  const v = await newVapid();
  const header = await vapidAuthorization('https://push.example.test/send/abc', v.keys, 1_000_000);
  const m = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(header)!;
  assertEquals(m[4], v.keys.publicKey);
  const claims = JSON.parse(new TextDecoder().decode(b64urlDecode(m[2])));
  assertEquals(claims, { aud: 'https://push.example.test', exp: 1_000_000 + 43200, sub: 'https://example.test' });
  const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, v.verify, ab(b64urlDecode(m[3])), ab(new TextEncoder().encode(`${m[1]}.${m[2]}`)));
  assert(ok);
});

Deno.test('sendPush：成功、失效（404／410）、其他失敗', async () => {
  const v = await newVapid();
  const client = await newClient();
  const target = { endpoint: 'https://push.example.test/a', p256dh: client.p256dh, auth: client.auth };
  let seen: Request | null = null;
  const mk = (status: number) => ((url: string, init: RequestInit) => {
    seen = new Request(url, init);
    return Promise.resolve(new Response(null, { status }));
  }) as unknown as typeof fetch;
  assertEquals(await sendPush(target, { a: 1 }, v.keys, { fetch: mk(201) }), 'ok');
  assertEquals(seen!.headers.get('content-encoding'), 'aes128gcm');
  assertEquals(await decrypt(new Uint8Array(await seen!.arrayBuffer()), client), '{"a":1}');
  assertEquals(await sendPush(target, {}, v.keys, { fetch: mk(410) }), 'gone');
  assertEquals(await sendPush(target, {}, v.keys, { fetch: mk(404) }), 'gone');
  assertEquals(await sendPush(target, {}, v.keys, { fetch: mk(500) }), 'failed');
  assertEquals(await sendPush(target, {}, v.keys, { fetch: (() => Promise.reject(new Error('x'))) as unknown as typeof fetch }), 'failed');
  assertEquals(await sendPush({ ...target, endpoint: 'http://insecure.test' }, {}, v.keys, { fetch: mk(201) }), 'gone');
});
