// link 的處理流程（和 Deno.serve、Supabase 用戶端分開，才能單獨測試）。
// 16 第六節：rate_check → 正規化 → 短網址先轉址 → 快取 → 抓卡片 → 判斷 kind → upsert_ancestor。
// 抓不到不是錯誤，回只有網域與連結的卡片（fetch_status = 'failed'）。紀錄只有原因代號，不含網址。
import { classifyKind, displayDomain, parseLink, parseWebLink, type ParsedLink } from '../../../packages/core/src/index.ts';
import { decodeHtml, fetchStatusOf, parseOEmbed, parseOpenGraph, type CardMeta, type SocialSite } from './card.ts';
import { BlockedError, readLimited, safeFetch, TIMEOUT_MS, type FetchDeps } from './ssrf.ts';
import { copyThumbnail, isExpiringUrl, type ThumbnailDeps } from './thumbnail.ts';

export const RATE_PER_MINUTE = 20;
export const RATE_PER_HOUR = 120;
export const CACHE_MS = 30 * 24 * 60 * 60 * 1000;
export const FAILED_RETRY_MS = 60 * 60 * 1000; // 抓失敗的 1 小時內不重抓
export const MAX_URL_LENGTH = 2000;
export const MAX_REQUEST_BYTES = 8 * 1024;

export interface AncestorRow {
  id: string;
  key: string;
  url: string;
  kind: 'video' | 'article' | 'post' | 'link';
  title: string | null;
  thumbnail_url: string | null;
  site_name: string | null;
  domain: string;
  embeddable: boolean;
  fetch_status: 'ok' | 'partial' | 'failed';
  fetched_at: string;
  created_at: string;
  updated_at: string;
}

export interface UpsertInput {
  key: string;
  url: string;
  kind: AncestorRow['kind'];
  title: string | null;
  thumbnailUrl: string | null;
  siteName: string | null;
  domain: string;
  embeddable: boolean;
  fetchStatus: AncestorRow['fetch_status'];
}

// upsert_ancestor 的參數。空值一定要傳 null：PostgREST 以參數名稱找函式，
// 省略的參數（undefined）而函式沒有預設值時會找不到函式（PGRST202）。
export function upsertAncestorArgs(i: UpsertInput) {
  return {
    p_key: i.key,
    p_url: i.url,
    p_kind: i.kind,
    p_title: i.title,
    p_thumbnail_url: i.thumbnailUrl,
    p_site_name: i.siteName,
    p_domain: i.domain,
    p_embeddable: i.embeddable,
    p_fetch_status: i.fetchStatus,
  };
}

export interface LinkDeps extends ThumbnailDeps {
  now(): number;
  // 回 'inactive' = 帳號不是啟用中
  rateCheck(): Promise<'ok' | 'limited' | 'inactive'>;
  find(key: string): Promise<AncestorRow | null>;
  upsert(input: UpsertInput): Promise<AncestorRow>;
}

export type LinkResult =
  | { status: 200; ancestor: AncestorRow }
  | { status: 400 | 403 | 413 | 429 | 500; error: string };

export async function handleLink(deps: LinkDeps, rawBody: string): Promise<LinkResult> {
  if (new TextEncoder().encode(rawBody).length > MAX_REQUEST_BYTES) return { status: 413, error: 'too_large' };
  let url: unknown;
  try {
    url = (JSON.parse(rawBody) as { url?: unknown }).url;
  } catch {
    return { status: 400, error: 'invalid_input' };
  }
  if (typeof url !== 'string' || url.trim() === '' || url.length > MAX_URL_LENGTH) return { status: 400, error: 'invalid_input' };

  let parsed = parseLink(url);
  if (parsed.status === 'invalid') return { status: 400, error: 'invalid_url' };

  try {
    const rate = await deps.rateCheck();
    if (rate === 'inactive') return { status: 403, error: 'forbidden' };
    if (rate === 'limited') return { status: 429, error: 'rate_limited' };

    // 一個共用的逾時：短網址轉址加抓卡片合起來 10 秒
    const signal = AbortSignal.timeout(TIMEOUT_MS);

    if (parsed.status === 'short') {
      const finalUrl = await resolveShort(parsed.url, deps, signal);
      parsed = finalUrl ? parseLink(finalUrl) : { status: 'invalid' };
      // 轉址後還是短網址、或落在不認得的頁面（登入頁等）：當一般網址處理
      if (parsed.status === 'short' && finalUrl) parsed = parseWebLink(finalUrl);
      if (parsed.status === 'invalid') return { status: 400, error: 'invalid_url' };
    }
    if (parsed.status !== 'ok') return { status: 400, error: 'invalid_url' };
    const link = parsed;

    const cached = await deps.find(link.key);
    if (cached && isFresh(cached, deps.now())) return { status: 200, ancestor: cached };

    const ancestor = await deps.upsert(await buildCard(link, link.key, deps, signal));
    return { status: 200, ancestor };
  } catch (e) {
    console.error('link: failed', e instanceof Error ? e.constructor.name : 'unknown');
    return { status: 500, error: 'server_error' };
  }
}

// 抓卡片、判斷類型、需要時存縮圖副本，組成要寫進祖先的資料。key 是要寫進哪一筆（重抓舊資料時沿用原本的鍵值）
async function buildCard(link: Extract<ParsedLink, { status: 'ok' }>, key: string, deps: ThumbnailDeps, signal: AbortSignal): Promise<UpsertInput> {
  const card = await fetchCard(link, deps, signal);
  const kind = classifyKind(link, { ogType: card.og?.type, oembedType: card.oembed?.type });
  const meta = { ...card.og, ...stripEmpty(card.oembed) } as CardMeta;
  const fetchStatus = fetchStatusOf(meta);
  // 縮圖網址會過期：存一份副本，卡片改用副本的網址
  if (meta.thumbnailUrl && isExpiringUrl(meta.thumbnailUrl)) {
    meta.thumbnailUrl = (await copyThumbnail(meta.thumbnailUrl, key, deps, signal)) ?? meta.thumbnailUrl;
  }
  return {
    key,
    url: link.url,
    kind,
    title: meta.title ?? null,
    thumbnailUrl: meta.thumbnailUrl ?? null,
    siteName: meta.siteName ?? null,
    domain: link.domain,
    embeddable: card.embeddable,
    fetchStatus,
  };
}

export interface RefreshDeps extends ThumbnailDeps {
  upsert(input: UpsertInput): Promise<AncestorRow>;
}

// 一次性重抓已經存在的祖先（maintenance 的 refresh_ancestors）：用現在的規則重抓，
// 寫回原本那一筆（鍵值不變），用到它的想做與紀錄就一起修好。回傳這次抓到的程度；網址解析不了回 null
export async function refreshAncestor(row: { key: string; url: string }, deps: RefreshDeps): Promise<UpsertInput['fetchStatus'] | null> {
  const link = parseLink(row.url);
  if (link.status !== 'ok') return null;
  const input = await buildCard(link, row.key, deps, AbortSignal.timeout(TIMEOUT_MS));
  await deps.upsert(input);
  return input.fetchStatus;
}

function isFresh(row: AncestorRow, now: number): boolean {
  const age = now - Date.parse(row.fetched_at);
  return row.fetch_status === 'failed' ? age < FAILED_RETRY_MS : age < CACHE_MS;
}

function stripEmpty(m: CardMeta | undefined): CardMeta {
  const out: CardMeta = {};
  for (const [k, v] of Object.entries(m ?? {})) if (v) (out as Record<string, string>)[k] = v;
  return out;
}

// 短網址：跟著轉址到最後；擋下或出錯時回 null（呼叫端回 invalid_url）
async function resolveShort(url: string, deps: FetchDeps, signal: AbortSignal): Promise<string | null> {
  try {
    const { finalUrl, response } = await safeFetch(url, deps, signal);
    await response.body?.cancel();
    return finalUrl;
  } catch (e) {
    console.error('link: short failed', e instanceof BlockedError ? e.reason : 'fetch_error');
    return null;
  }
}

interface FetchedCard {
  og?: CardMeta;
  oembed?: CardMeta;
  embeddable: boolean;
}

// 抓不到一律吞掉、回空的卡片（只記原因代號）
async function fetchCard(link: Extract<ParsedLink, { status: 'ok' }>, deps: FetchDeps, signal: AbortSignal): Promise<FetchedCard> {
  const result: FetchedCard = { embeddable: false };
  // Threads、Facebook 的一般貼文、小紅書大多抓不到，不硬抓（Facebook 的影片與 Instagram 照常讀 OpenGraph）
  if (link.kind === 'post' && link.provider !== 'instagram') return result;
  try {
    if (link.provider === 'youtube') {
      const oembed = await fetchOEmbed(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(link.url)}`, deps, signal);
      if (oembed) {
        result.oembed = oembed;
        result.embeddable = true; // 作者關掉嵌入時 oEmbed 會回 401，改走網頁
        return result;
      }
    } else if (link.provider === 'tiktok') {
      // TikTok 的 oEmbed 常常沒有標題與縮圖：沒有就讀網頁的 OpenGraph
      const oembed = await fetchOEmbed(`https://www.tiktok.com/oembed?url=${encodeURIComponent(link.url)}`, deps, signal);
      if (oembed) {
        result.oembed = oembed;
        if (oembed.title && oembed.thumbnailUrl) return result;
      }
    }
    result.og = await fetchOpenGraph(link.url, deps, signal, socialSite(link));
  } catch (e) {
    console.error('link: card failed', e instanceof BlockedError ? e.reason : 'fetch_error');
  }
  return result;
}

async function fetchOEmbed(endpoint: string, deps: FetchDeps, signal: AbortSignal): Promise<CardMeta | null> {
  try {
    const { response } = await safeFetch(endpoint, deps, signal);
    if (!response.ok) {
      await response.body?.cancel();
      return null;
    }
    const bytes = await readLimited(response, 256 * 1024);
    return parseOEmbed(JSON.parse(new TextDecoder().decode(bytes)));
  } catch (e) {
    console.error('link: oembed failed', e instanceof BlockedError ? e.reason : 'fetch_error');
    return null;
  }
}

function socialSite(link: Extract<ParsedLink, { status: 'ok' }>): SocialSite | undefined {
  if (link.provider === 'instagram') return 'instagram';
  if (link.domain === 'facebook.com') return 'facebook';
  return undefined;
}

async function fetchOpenGraph(url: string, deps: FetchDeps, signal: AbortSignal, site?: SocialSite): Promise<CardMeta | undefined> {
  const { finalUrl, response } = await safeFetch(url, deps, signal);
  const type = response.headers.get('content-type') ?? '';
  if (!response.ok || !/text\/html|application\/xhtml/i.test(type)) {
    await response.body?.cancel();
    return undefined;
  }
  const bytes = await readLimited(response, undefined, /<\/head>/i);
  return parseOpenGraph(decodeHtml(bytes, type), finalUrl, { site });
}

export { displayDomain };
