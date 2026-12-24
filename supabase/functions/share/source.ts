// 「想加入」限速用的來源（02 L〈想加入〉、04 ADR-07）：不存位址，只存打亂後的代碼。

/** 呼叫者的位址。IPv6 只看前 64 位元：同一條線路可以任意換後面那一半 */
export function clientNetwork(headers: Headers): string {
  // cf-connecting-ip 由 Cloudflare 覆寫，呼叫者偽造不了；x-forwarded-for 是沒有前者時的退路（本機）
  const raw = headers.get('cf-connecting-ip') ?? headers.get('x-forwarded-for')?.split(',')[0];
  const address = raw?.trim().toLowerCase() ?? '';
  if (!address) return 'unknown';
  if (!address.includes(':')) return address;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(address);
  if (mapped) return mapped[1]!;
  const [head = '', tail] = address.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups = tail === undefined ? left : [...left, ...Array(Math.max(8 - left.length - right.length, 0)).fill('0'), ...right];
  return groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':');
}

export async function sourceHash(headers: Headers, secret: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const digest = await crypto.subtle.sign('HMAC', key, encoder.encode(`join:${clientNetwork(headers)}`));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}
