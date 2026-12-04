// Web Push（RFC 8030）：VAPID 簽章（RFC 8292）＋ aes128gcm 加密（RFC 8188、RFC 8291），只用標準的 Web Crypto。
// 沒有任何使用者的內容會寫進紀錄；呼叫的人只拿到結果代號。

export interface PushTarget {
  endpoint: string;
  p256dh: string; // 瀏覽器的公開金鑰，base64url（65 位元組）
  auth: string; // 瀏覽器的認證密碼，base64url（16 位元組）
}

export interface VapidKeys {
  publicKey: string; // base64url，65 位元組未壓縮的 P-256 公開金鑰
  privateKey: string; // base64url，32 位元組
  subject: string; // https:// 網址或 mailto:（推播服務要求有聯絡方式）
}

export type PushOutcome = 'ok' | 'gone' | 'failed';

const enc = new TextEncoder();

export function b64urlDecode(s: string): Uint8Array {
  const p = s.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(p + '='.repeat((4 - (p.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

export function b64urlEncode(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

// BufferSource 的型別在不同 Deno 版本略有差異，統一在這裡轉
const buf = (u: Uint8Array): ArrayBuffer => u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer;

async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, bytes: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', buf(ikm), 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: buf(salt), info: buf(info) }, key, bytes * 8));
}

// RFC 8291：把訊息加密成單一筆 aes128gcm 紀錄（訊息不超過 3993 位元組）
export async function encryptPayload(
  plaintext: Uint8Array,
  target: Pick<PushTarget, 'p256dh' | 'auth'>,
  opts: { salt?: Uint8Array; serverKeys?: CryptoKeyPair } = {},
): Promise<Uint8Array> {
  if (plaintext.length > 3993) throw new Error('payload_too_large');
  const uaPublic = b64urlDecode(target.p256dh);
  const authSecret = b64urlDecode(target.auth);
  const salt = opts.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const server = opts.serverKeys ?? ((await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', server.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', buf(uaPublic), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, server.privateKey, 256));

  const ikm = await hkdf(authSecret, shared, concat(enc.encode('WebPush: info\0'), uaPublic, asPublic), 32);
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);

  const aes = await crypto.subtle.importKey('raw', buf(cek), 'AES-GCM', false, ['encrypt']);
  // 最後（也是唯一）一筆紀錄以 0x02 結尾
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: buf(nonce) }, aes, buf(concat(plaintext, new Uint8Array([2])))));
  const header = new Uint8Array(21);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096);
  header[20] = asPublic.length;
  return concat(header, asPublic, cipher);
}

async function importVapidPrivate(keys: VapidKeys): Promise<CryptoKey> {
  const pub = b64urlDecode(keys.publicKey);
  if (pub.length !== 65 || pub[0] !== 4) throw new Error('bad_vapid_public_key');
  return await crypto.subtle.importKey(
    'jwk',
    { kty: 'EC', crv: 'P-256', d: keys.privateKey, x: b64urlEncode(pub.slice(1, 33)), y: b64urlEncode(pub.slice(33, 65)) },
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );
}

// RFC 8292：Authorization 標頭。aud 是推播服務網址的來源（不含路徑）
export async function vapidAuthorization(endpoint: string, keys: VapidKeys, nowSeconds: number): Promise<string> {
  const aud = new URL(endpoint).origin;
  const header = b64urlEncode(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64urlEncode(enc.encode(JSON.stringify({ aud, exp: nowSeconds + 12 * 3600, sub: keys.subject })));
  const unsigned = `${header}.${claims}`;
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, await importVapidPrivate(keys), enc.encode(unsigned)));
  return `vapid t=${unsigned}.${b64urlEncode(sig)}, k=${keys.publicKey}`;
}

export interface SendOptions {
  ttlSeconds?: number;
  urgency?: 'very-low' | 'low' | 'normal' | 'high';
  fetch?: typeof fetch;
  now?: () => number;
}

// 送一則；404、410 表示訂閱已經失效。不丟出錯誤，只回結果代號
export async function sendPush(target: PushTarget, payload: unknown, keys: VapidKeys, opts: SendOptions = {}): Promise<PushOutcome> {
  try {
    if (!target.endpoint.startsWith('https://')) return 'gone';
    const body = await encryptPayload(enc.encode(JSON.stringify(payload)), target);
    const authorization = await vapidAuthorization(target.endpoint, keys, Math.floor((opts.now?.() ?? Date.now()) / 1000));
    const res = await (opts.fetch ?? fetch)(target.endpoint, {
      method: 'POST',
      headers: {
        authorization,
        'content-encoding': 'aes128gcm',
        'content-type': 'application/octet-stream',
        ttl: String(opts.ttlSeconds ?? 24 * 3600),
        urgency: opts.urgency ?? 'normal',
      },
      body: buf(body),
    });
    await res.body?.cancel();
    if (res.ok) return 'ok';
    if (res.status === 404 || res.status === 410) return 'gone';
    return 'failed';
  } catch {
    return 'failed';
  }
}
