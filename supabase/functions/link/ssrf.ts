// 在伺服器抓外面的網址時的防護（04 ADR-22「安全」）：
// 只允許 http／https 的 80／443、不帶憑證；網址是 IP 就直接檢查，是網域就先解析 DNS、每個位址都要是公開位址；
// 重新導向最多 5 跳、每一跳重新檢查；整段 10 秒、回應 2 MB 上限。
// 已知限制：DNS 在檢查與連線之間被換掉（DNS rebinding）擋不住，風險見 ADR-22。

export const MAX_REDIRECTS = 5;
export const TIMEOUT_MS = 10_000;
export const MAX_BYTES = 2 * 1024 * 1024;

export class BlockedError extends Error {
  constructor(public reason: string) {
    super(reason);
  }
}

function parseIPv4(s: string): number[] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s);
  if (!m) return null;
  const parts = m.slice(1).map(Number);
  return parts.every((n) => n <= 255) ? parts : null;
}

// 內部網路與保留位址（含雲端 metadata 的 169.254.169.254）
export function isPublicIPv4(parts: number[]): boolean {
  const [a, b, c] = parts as [number, number, number, number];
  if (a === 0 || a === 10 || a === 127) return false;
  if (a === 100 && b >= 64 && b <= 127) return false; // CGNAT
  if (a === 169 && b === 254) return false; // link-local
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return false;
  if (a === 192 && b === 88 && c === 99) return false;
  if (a === 192 && b === 168) return false;
  if (a === 198 && (b === 18 || b === 19)) return false;
  if (a === 198 && b === 51 && c === 100) return false;
  if (a === 203 && b === 0 && c === 113) return false;
  if (a >= 224) return false; // 多播、保留、廣播
  return true;
}

// 把 IPv6 文字展開成 8 個 16 位元的值；不合法回 null。支援 :: 縮寫與結尾的 IPv4 寫法
export function parseIPv6(input: string): number[] | null {
  let s = input.toLowerCase();
  const zone = s.indexOf('%');
  if (zone >= 0) s = s.slice(0, zone);
  const tail = /(\d{1,3}(?:\.\d{1,3}){3})$/.exec(s);
  if (tail) {
    const v4 = parseIPv4(tail[1]!);
    if (!v4) return null;
    s = s.slice(0, tail.index) + ((v4[0]! << 8) | v4[1]!).toString(16) + ':' + ((v4[2]! << 8) | v4[3]!).toString(16);
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const toGroups = (h: string) => (h === '' ? [] : h.split(':'));
  const head = toGroups(halves[0]!);
  const rest = halves.length === 2 ? toGroups(halves[1]!) : [];
  if (halves.length === 1 && head.length !== 8) return null;
  if (halves.length === 2 && head.length + rest.length > 7) return null;
  const zeros = halves.length === 2 ? new Array<string>(8 - head.length - rest.length).fill('0') : [];
  const groups = [...head, ...zeros, ...rest];
  if (groups.length !== 8) return null;
  const out: number[] = [];
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
    out.push(parseInt(g, 16));
  }
  return out;
}

// 只放行全球單播（2000::/3），再扣掉文件用、Teredo、6to4。回送、link-local、ULA、多播、
// IPv4 對應（::ffff:）、NAT64 等都不在 2000::/3 裡，一律擋掉
export function isPublicIPv6(g: number[]): boolean {
  const g0 = g[0]!;
  if ((g0 & 0xe000) !== 0x2000) return false;
  if (g0 === 0x2001 && g[1] === 0x0000) return false; // Teredo
  if (g0 === 0x2001 && g[1] === 0x0db8) return false; // 文件用
  if (g0 === 0x2002) return false; // 6to4（內嵌 IPv4）
  return true;
}

export function isPublicAddress(addr: string): boolean {
  const v4 = parseIPv4(addr);
  if (v4) return isPublicIPv4(v4);
  const v6 = parseIPv6(addr);
  if (v6) return isPublicIPv6(v6);
  return false;
}

const BLOCKED_NAME = /(^|\.)(localhost|local|localdomain|internal|intranet|lan|home|corp|private|test|invalid|example)$/;

export type Resolver = (host: string) => Promise<string[]>;

export const denoResolver: Resolver = async (host) => {
  const out: string[] = [];
  for (const type of ['A', 'AAAA'] as const) {
    try {
      out.push(...(await Deno.resolveDns(host, type)));
    } catch {
      // 這個類型沒有紀錄
    }
  }
  return out;
};

// 檢查一個要抓的網址；通過回傳解析後的 URL，不通過丟 BlockedError
export async function assertSafeUrl(raw: string, resolve: Resolver): Promise<URL> {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new BlockedError('bad_url');
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new BlockedError('bad_scheme');
  if (u.username || u.password) throw new BlockedError('credentials');
  const port = u.port === '' ? (u.protocol === 'https:' ? '443' : '80') : u.port;
  if (port !== '80' && port !== '443') throw new BlockedError('bad_port');

  let host = u.hostname.toLowerCase().replace(/\.$/, '');
  if (host.startsWith('[') && host.endsWith(']')) {
    host = host.slice(1, -1);
    const v6 = parseIPv6(host);
    if (!v6 || !isPublicIPv6(v6)) throw new BlockedError('private_address');
    return u;
  }
  if (parseIPv4(host)) {
    if (!isPublicAddress(host)) throw new BlockedError('private_address');
    return u;
  }
  if (host === '' || BLOCKED_NAME.test(host) || !host.includes('.')) throw new BlockedError('private_host');
  const addrs = await resolve(host);
  if (addrs.length === 0) throw new BlockedError('unresolvable');
  if (!addrs.every(isPublicAddress)) throw new BlockedError('private_address');
  return u;
}

export interface FetchDeps {
  fetch: (url: string, init: { headers: Record<string, string>; redirect: 'manual'; signal: AbortSignal }) => Promise<Response>;
  resolve: Resolver;
}

export interface Fetched {
  finalUrl: string;
  response: Response;
}

const HEADERS = {
  'user-agent': 'Mozilla/5.0 (compatible; LinkCardBot/1.0)',
  accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.5',
  'accept-language': 'zh-TW,zh;q=0.9,en;q=0.5',
};

// GET 並手動跟著轉址：每一跳都重新檢查，最多 MAX_REDIRECTS 跳，整段共用同一個逾時
export async function safeFetch(url: string, deps: FetchDeps, signal: AbortSignal): Promise<Fetched> {
  let current = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const u = await assertSafeUrl(current, deps.resolve);
    const res = await deps.fetch(u.toString(), { headers: HEADERS, redirect: 'manual', signal });
    if (res.status >= 300 && res.status < 400 && res.headers.has('location')) {
      await res.body?.cancel();
      try {
        current = new URL(res.headers.get('location')!, u).toString();
      } catch {
        throw new BlockedError('bad_redirect');
      }
      continue;
    }
    return { finalUrl: u.toString(), response: res };
  }
  throw new BlockedError('too_many_redirects');
}

// 讀回應內容，最多 maxBytes；stopAt 出現（例如 </head>）就提早停。超過上限就截斷（不是錯誤）
export async function readLimited(res: Response, maxBytes = MAX_BYTES, stopAt?: RegExp): Promise<Uint8Array> {
  const reader = res.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let total = 0;
  const latin = new TextDecoder('latin1');
  let seen = '';
  while (total < maxBytes) {
    const { done, value } = await reader.read();
    if (done || !value) break;
    const room = maxBytes - total;
    const part = value.length > room ? value.subarray(0, room) : value;
    chunks.push(part);
    total += part.length;
    if (stopAt) {
      seen += latin.decode(part);
      if (stopAt.test(seen)) break;
      if (seen.length > 64) seen = seen.slice(-64); // 只留尾巴，避免標籤被切在兩塊之間
    }
  }
  await reader.cancel().catch(() => {});
  const bytes = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    bytes.set(c, off);
    off += c.length;
  }
  return bytes;
}
