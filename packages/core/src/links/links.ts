// 參考連結：網址 → 統一鍵值（02 D 節、04 ADR-22）。
// 前端用來先判斷是不是同一個祖先，`link` Edge Function 用來決定要抓什麼、存成哪一筆。
// 只用標準的 URL，不連網；短網址只標記「要先轉址」，轉址由後端做。

// 標準的 URL（瀏覽器、Deno、Node 都有）；這個套件不引入 DOM 或 Node 的型別，只宣告用到的部分
declare class URLSearchParams {
  constructor(init?: string);
  keys(): Iterable<string>;
  delete(name: string): void;
  sort(): void;
  get(name: string): string | null;
  toString(): string;
}
declare class URL {
  constructor(url: string);
  protocol: string;
  username: string;
  password: string;
  hostname: string;
  pathname: string;
  search: string;
  hash: string;
  readonly searchParams: URLSearchParams;
  toString(): string;
}

export type LinkKind = 'video' | 'article' | 'post' | 'link';
export type LinkProvider = 'youtube' | 'tiktok' | 'instagram' | 'threads' | 'web';

export const MAX_LINK_INPUT_LENGTH = 2000;
export const MAX_LINK_KEY_LENGTH = 600;

export type ParsedLink =
  // 已經能算出鍵值。url 是洗掉追蹤參數後的正式網址
  | { status: 'ok'; key: string; url: string; kind: LinkKind; provider: LinkProvider; domain: string }
  // 短網址：要先跟著轉址，拿到最後的網址再解析一次
  | { status: 'short'; url: string; domain: string }
  | { status: 'invalid' };

// 追蹤與分享用的參數，洗掉之後同一個頁面才會配在一起
const TRACKING_PARAM =
  /^(utm_.*|si|fbclid|gclid|dclid|msclkid|twclid|yclid|igshid|igsh|feature|ref|ref_src|ref_url|xsec_.*|share_.*|_r|_t|is_from_webapp|sender_device|web_id|wtsid|mibextid|mc_cid|mc_eid|spm|scm|srsltid|_hsenc|_hsmi)$/i;

const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;
const CODE = /^[A-Za-z0-9_-]+$/;
const DIGITS = /^\d+$/;

// 網址本身就說明是貼文的網站（大多抓不到卡片，見 02 D「抓卡片的層次」）；Facebook 的影片另外判斷
const POST_HOSTS = new Set(['facebook.com', 'fb.com', 'xiaohongshu.com', 'xhslink.com']);
// 要先轉址的短網址網域
const SHORT_HOSTS = new Set(['vm.tiktok.com', 'vt.tiktok.com', 'fb.watch', 'xhslink.com']);

export function hostOf(url: URL): string {
  return url.hostname.toLowerCase().replace(/\.$/, '');
}

// 拿掉 www／m／mobile／music 等前綴，只用來比對平台
function platformHost(host: string): string {
  return host.replace(/^(www|m|mobile|music|web)\./, '');
}

function parseHttpUrl(raw: string): URL | null {
  const text = raw.trim();
  if (text.length === 0 || text.length > MAX_LINK_INPUT_LENGTH) return null;
  let u: URL;
  try {
    u = new URL(text);
  } catch {
    return null;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (u.username || u.password) return null; // 不帶任何使用者的憑證
  if (u.hostname === '') return null;
  return u;
}

// 洗掉追蹤參數、參數排序、去掉 hash；其他參數保留（有些網站的頁面靠參數區分）
function cleanedSearch(u: URL): string {
  const params = new URLSearchParams(u.search);
  for (const k of [...params.keys()]) if (TRACKING_PARAM.test(k)) params.delete(k);
  params.sort();
  const s = params.toString();
  return s ? `?${s}` : '';
}

function trimTrailingSlash(path: string): string {
  return path.length > 1 ? path.replace(/\/+$/, '') || '/' : path;
}

function ok(
  key: string,
  url: string,
  kind: LinkKind,
  provider: LinkProvider,
  domain: string,
): ParsedLink {
  if (key.length > MAX_LINK_KEY_LENGTH) return { status: 'invalid' };
  return { status: 'ok', key, url, kind, provider, domain };
}

export function parseLink(raw: string): ParsedLink {
  const u = parseHttpUrl(raw);
  if (!u) return { status: 'invalid' };
  const fullHost = hostOf(u);
  const host = platformHost(fullHost);
  const parts = u.pathname.split('/').filter(Boolean);

  // 短網址：先轉址
  if (
    SHORT_HOSTS.has(host) ||
    (host === 'tiktok.com' && parts[0] === 't') ||
    (host === 'facebook.com' && parts[0] === 'share')
  ) {
    const s = new URL(u.toString());
    s.hash = '';
    return { status: 'short', url: s.toString(), domain: host };
  }

  // YouTube
  if (host === 'youtu.be') {
    const id = parts[0] ?? '';
    if (YOUTUBE_ID.test(id)) return youtube(id);
  } else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    let id: string | undefined;
    if (parts[0] === 'watch') id = u.searchParams.get('v') ?? undefined;
    else if (['shorts', 'embed', 'live', 'v'].includes(parts[0] ?? '')) id = parts[1];
    if (id && YOUTUBE_ID.test(id)) return youtube(id);
  }

  // TikTok
  if (host === 'tiktok.com') {
    const i = parts.indexOf('video');
    const id = parts[i + 1] ?? '';
    if (i >= 0 && DIGITS.test(id)) {
      return ok(`tiktok:${id}`, `https://www.tiktok.com/${parts.slice(0, i + 2).join('/')}`, 'video', 'tiktok', 'tiktok.com');
    }
  }

  // Instagram：貼文、Reel、IGTV 同一組代碼，可帶 /帳號/ 前綴
  if (host === 'instagram.com' || host === 'instagr.am') {
    const i = parts.findIndex((p) => ['p', 'reel', 'reels', 'tv'].includes(p));
    const code = parts[i + 1] ?? '';
    if (i >= 0 && CODE.test(code)) {
      const type = parts[i] === 'reels' ? 'reel' : parts[i];
      // Reel、IGTV 是影片；網頁的 og:type 一律寫 article，不能拿來判斷
      const kind: LinkKind = type === 'p' ? 'post' : 'video';
      return ok(`instagram:${code}`, `https://www.instagram.com/${type}/${code}/`, kind, 'instagram', 'instagram.com');
    }
  }

  // Threads：threads.net 會轉到 threads.com，兩個都認
  if (host === 'threads.net' || host === 'threads.com') {
    const i = parts.indexOf('post');
    const code = parts[i + 1] ?? '';
    if (i >= 0 && CODE.test(code)) {
      return ok(`threads:${code}`, `https://www.threads.com/${parts.slice(0, i + 2).join('/')}`, 'post', 'threads', 'threads.com');
    }
  }

  // Facebook 的影片與 Reel：抓得到縮圖，當影片；同一支影片的各種網址配在一起
  if (host === 'facebook.com' || host === 'fb.com') {
    const id = facebookVideoId(u, parts);
    if (id) return ok(`web:facebook.com/watch?v=${id}`, `https://www.facebook.com/watch/?v=${id}`, 'video', 'web', 'facebook.com');
  }

  return webLinkFrom(u);
}

// /reel/ID、/watch/?v=ID、/粉專/videos/ID、/粉專/videos/說明/ID
function facebookVideoId(u: URL, parts: string[]): string | null {
  if (parts[0] === 'reel' || parts[0] === 'reels') return DIGITS.test(parts[1] ?? '') ? parts[1]! : null;
  if (parts[0] === 'watch') {
    const v = u.searchParams.get('v') ?? '';
    return DIGITS.test(v) ? v : null;
  }
  const i = parts.indexOf('videos');
  if (i < 0) return null;
  const id = parts.slice(i + 1).reverse().find((p) => DIGITS.test(p));
  return id ?? null;
}

// 不判斷平台，直接當一般網址處理（短網址轉址後落在不認得的頁面時用）
export function parseWebLink(raw: string): ParsedLink {
  const u = parseHttpUrl(raw);
  return u ? webLinkFrom(u) : { status: 'invalid' };
}

// 其他網址（含 YouTube 等平台上不是單一影片或貼文的頁面）：
// web:網域/路徑?參數。http 與 https 視為同一個
function webLinkFrom(u: URL): ParsedLink {
  const fullHost = hostOf(u);
  const path = trimTrailingSlash(u.pathname);
  const search = cleanedSearch(u);
  const webHost = fullHost.replace(/^www\./, '');
  const canonical = new URL(u.toString());
  canonical.hash = '';
  canonical.search = search;
  canonical.pathname = path;
  const kind: LinkKind = POST_HOSTS.has(platformHost(webHost)) ? 'post' : 'link';
  const keyPath = path === '/' ? '' : path;
  return ok(`web:${webHost}${keyPath}${search}`, canonical.toString(), kind, 'web', webHost);
}

function youtube(id: string): ParsedLink {
  return ok(`youtube:${id}`, `https://www.youtube.com/watch?v=${id}`, 'video', 'youtube', 'youtube.com');
}

// 網頁自己標的類型（OpenGraph 的 og:type、oEmbed 的 type）；平台已經確定類型的不被覆蓋
export interface LinkTypeHints {
  ogType?: string | null;
  oembedType?: string | null;
}

export function classifyKind(link: Extract<ParsedLink, { status: 'ok' }>, hints: LinkTypeHints = {}): LinkKind {
  if (link.provider !== 'web') return link.kind;
  if (link.kind === 'post' || link.kind === 'video') return link.kind;
  const og = (hints.ogType ?? '').trim().toLowerCase();
  const oembed = (hints.oembedType ?? '').trim().toLowerCase();
  if (oembed === 'video' || og.startsWith('video')) return 'video';
  if (og === 'article' || og.startsWith('article')) return 'article';
  return 'link';
}

// 連結卡片上的來源網域（抓不到卡片時顯示這個）
export function displayDomain(url: string): string {
  const u = parseHttpUrl(url);
  return u ? hostOf(u).replace(/^www\./, '') : '';
}

// 從分享進來的一段文字裡抓第一個網址（Android 常把網址放在 text；使用者也可能貼整段話）
export function extractFirstUrl(text: string): string | null {
  const m = /https?:\/\/[^\s<>"'，。、）)」]+/i.exec(text);
  return m ? m[0].replace(/[.,;:!?]+$/, '') : null;
}

// YouTube 嵌入播放器的網址（youtube-nocookie.com）；只有 youtube 鍵值才有
export function youtubeEmbedUrl(key: string): string | null {
  const m = /^youtube:([A-Za-z0-9_-]{11})$/.exec(key);
  return m ? `https://www.youtube-nocookie.com/embed/${m[1]}?autoplay=1&rel=0` : null;
}
