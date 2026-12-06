// 從 oEmbed 與網頁的 OpenGraph 取標題與縮圖（02 D「抓卡片的層次」）。只讀 <head>，不執行網頁的程式。

export interface CardMeta {
  title?: string;
  thumbnailUrl?: string;
  siteName?: string;
  type?: string; // og:type 或 oEmbed 的 type
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1]!.toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      try {
        return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
      } catch {
        return m;
      }
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

function clean(s: string | undefined | null, max: number): string | undefined {
  if (!s) return undefined;
  const t = decodeEntities(s).replace(/\s+/g, ' ').trim();
  return t ? Array.from(t).slice(0, max).join('') : undefined;
}

function httpUrl(raw: string | undefined, base: string): string | undefined {
  if (!raw) return undefined;
  try {
    const u = new URL(decodeEntities(raw).trim(), base);
    return (u.protocol === 'http:' || u.protocol === 'https:') && u.toString().length <= 2000 ? u.toString() : undefined;
  } catch {
    return undefined;
  }
}

// 用 content-type 的 charset，或網頁開頭的 <meta charset> 決定怎麼解碼；不認得就用 UTF-8
export function decodeHtml(bytes: Uint8Array, contentType: string | null): string {
  let label = /charset=["']?([\w-]+)/i.exec(contentType ?? '')?.[1];
  if (!label) {
    const head = new TextDecoder('latin1').decode(bytes.subarray(0, 4096));
    label = /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1];
  }
  try {
    return new TextDecoder(label ?? 'utf-8').decode(bytes);
  } catch {
    return new TextDecoder('utf-8').decode(bytes);
  }
}

function attrs(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(tag))) out[m[1]!.toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? '';
  return out;
}

// 只看 <head>（沒有 </head> 就看到結尾）的 meta 與 title
export type SocialSite = 'facebook' | 'instagram';

export function parseOpenGraph(html: string, baseUrl: string, opts: { site?: SocialSite } = {}): CardMeta {
  const end = html.search(/<\/head>/i);
  const head = end >= 0 ? html.slice(0, end) : html;
  const meta: Record<string, string> = {};
  for (const m of head.matchAll(/<meta\b[^>]*>/gi)) {
    const a = attrs(m[0]);
    const k = (a.property ?? a.name)?.toLowerCase();
    if (k && a.content !== undefined && !(k in meta)) meta[k] = a.content;
  }
  const titleTag = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(head)?.[1];
  const rawTitle = meta['og:title'] ?? meta['twitter:title'] ?? titleTag;
  return {
    title: opts.site === 'facebook' ? facebookTitle(rawTitle) : opts.site === 'instagram' ? instagramTitle(rawTitle) : clean(rawTitle, 300),
    thumbnailUrl: httpUrl(meta['og:image'] ?? meta['og:image:url'] ?? meta['twitter:image'], baseUrl),
    siteName: clean(meta['og:site_name'], 100),
    type: clean(meta['og:type'], 50)?.toLowerCase(),
  };
}

// Facebook 的標題是整篇貼文，前面可能帶觀看與心情的次數（介面不顯示次數）：
// 拿掉次數，只留第一行；只有「Facebook」的不算標題
const FB_COUNTS = /^[^|\n]*\d[^|\n]*(views|reactions|comments|plays|觀看|心情|留言|播放)[^|\n]*\|\s*/i;
export function facebookTitle(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const text = decodeEntities(raw).replace(FB_COUNTS, '');
  const line = text.split(/\r?\n/).find((l) => l.trim() !== '');
  const t = clean(line, 100);
  return t && !/^facebook$/i.test(t) ? t : undefined;
}

// Instagram 的標題是「作者 on Instagram: "整篇貼文"」：拿掉作者與引號，只留第一行；只有「Instagram」的不算標題
const IG_PREFIX = /^[^\n]*?(?:\son|\s*在)\s*Instagram[^:：\n]*[:：]\s*["“]?/i;
export function instagramTitle(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const text = decodeEntities(raw).replace(IG_PREFIX, '');
  const line = text.split(/\r?\n/).find((l) => l.trim() !== '')?.trim().replace(/["”]$/, '');
  const t = clean(line, 100);
  // 沒有內文時只剩「作者 on Instagram」，不算標題
  return t && !/^instagram$/i.test(t) && !/(?:\son|\s*在)\s*Instagram\S*$/i.test(t) ? t : undefined;
}

// oEmbed 的 JSON：只取 title、thumbnail_url、provider_name、type
export function parseOEmbed(json: unknown): CardMeta {
  if (typeof json !== 'object' || json === null) return {};
  const o = json as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === 'string' ? v : undefined);
  return {
    title: clean(str(o.title), 300),
    thumbnailUrl: /^https?:\/\//i.test(str(o.thumbnail_url) ?? '') ? httpUrl(str(o.thumbnail_url), 'https://invalid.invalid/') : undefined,
    siteName: clean(str(o.provider_name), 100),
    type: clean(str(o.type), 50)?.toLowerCase(),
  };
}

export function fetchStatusOf(m: CardMeta): 'ok' | 'partial' | 'failed' {
  if (m.title && m.thumbnailUrl) return 'ok';
  if (m.title || m.thumbnailUrl) return 'partial';
  return 'failed';
}
