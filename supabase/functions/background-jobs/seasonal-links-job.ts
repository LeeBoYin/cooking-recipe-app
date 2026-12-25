// seasonal_links 的處理流程（03〈找延伸閱讀〉）：先看上個月的文章還打不打得開，滿 3 篇就沿用；
// 不到 3 篇才請 Claude 找。程式檢查完再打開一次，確定不存在的丟掉，順便讀文章自己標的年月。
import { AI_TASKS } from '../_shared/ai-models.ts';
import { hashInput, UpstreamError } from '../_shared/ai/pipeline.ts';
import { createProtection, recordOutcome, type Rpc } from '../_shared/ai/usage.ts';
import { decodeHtml } from '../link/card.ts';
import { BlockedError, type FetchDeps, readLimited, safeFetch } from '../link/ssrf.ts';
import {
  buildLinksRequest, checkLinks, isUrlTitle, type LinksContext, type LinksRequest, type LinksResponse, type LinksTurn, MAX_LINKS, readSearches, readUrls,
  runLinksTurn, SEARCH_USD, siteOf, urlKey,
} from './seasonal-links.ts';

const MAX_PER_RUN = 4;
const START_BEFORE_MS = 40_000; // 這次執行超過這麼久就不再開始下一樣，時間留給後面的任務
const SEARCH_MS = 50_000; // 一樣食材叫 Claude 的時間，含接著送的
const OPEN_MS = 8_000;
const PAGE_BYTES = 1024 * 1024;

// ---------------------------------------------------------------------------
// 打開文章
// ---------------------------------------------------------------------------
// gone：頁面確定不存在，或轉址到名單外。month：文章自己標的發佈年月（'2026-03'），讀不到是 null
export type Opened = { gone: boolean; month: string | null };

// 只連名單上的網站，每一次轉址都重新檢查。網站擋程式、逾時、暫時出錯都當作還在，不繞過阻擋
export async function openArticle(url: string, deps: FetchDeps, timeoutMs = OPEN_MS): Promise<Opened> {
  const signal = AbortSignal.timeout(timeoutMs);
  const listedOnly: FetchDeps = {
    resolve: deps.resolve,
    fetch: (target, init) => {
      if (!siteOf(target)) throw new BlockedError('off_list');
      return deps.fetch(target, init);
    },
  };
  try {
    const { response } = await safeFetch(url, listedOnly, signal);
    const type = response.headers.get('content-type');
    if (!response.ok || !/html/i.test(type ?? '')) {
      await response.body?.cancel();
      return { gone: response.status === 404 || response.status === 410, month: null };
    }
    try {
      return { gone: false, month: readPublishedMonth(decodeHtml(await readLimited(response, PAGE_BYTES), type)) };
    } catch {
      return { gone: false, month: null };
    }
  } catch (e) {
    // 解析不到網域、轉太多次可能只是暫時的；其他被擋下的（名單外、內部位址…）不收
    const gone = e instanceof BlockedError && e.reason !== 'unresolvable' && e.reason !== 'too_many_redirects';
    return { gone, month: null };
  }
}

// 只認文章頁標給機器讀的發佈時間：<meta> 的 article:published_time、datePublished，或 JSON-LD 的 datePublished
export function readPublishedMonth(html: string, now = new Date()): string | null {
  const found: string[] = [];
  for (const [tag] of html.matchAll(/<meta\b[^>]*>/gi)) {
    if (!/(?:property|name|itemprop)\s*=\s*["']?(?:article:published_time|datePublished)(?=["'\s/>])/i.test(tag)) continue;
    const content = /content\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1];
    if (content) found.push(content);
  }
  const jsonLd = /"datePublished"\s*:\s*"([^"]+)"/.exec(html)?.[1];
  if (jsonLd) found.push(jsonLd);
  for (const raw of found) {
    const month = toMonth(raw.trim(), now);
    if (month) return month;
  }
  return null;
}

// 帶時區的換成台灣時間；沒帶的就照它寫的。未來的、太舊的都當作讀不到
function toMonth(raw: string, now: Date): string | null {
  const m = /^(\d{4})[-/](\d{1,2})(?:[-/]\d{1,2})?(?:$|[T\s])/.exec(raw);
  if (!m) return null;
  let month = `${m[1]}-${m[2]!.padStart(2, '0')}`;
  if (/T.*(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw)) {
    const at = new Date(raw);
    if (!Number.isNaN(at.getTime())) month = taiwanMonth(at);
  }
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(month) && month >= '1990-01' && month <= taiwanMonth(now) ? month : null;
}

const taiwanMonth = (at: Date) => new Date(at.getTime() + 8 * 3600_000).toISOString().slice(0, 7);

// ---------------------------------------------------------------------------
// 處理任務
// ---------------------------------------------------------------------------
export interface SeasonalLinksDeps {
  rpc: Rpc;
  send(req: LinksRequest, signal: AbortSignal): Promise<LinksResponse>;
  open(url: string): Promise<Opened>;
  now(): number;
  startedAt: number;
}

export interface SeasonalLinksSummary {
  claimed: number;
  reused: number; // 直接沿用上個月、沒叫 AI
  searched: number; // 請 AI 找過
  saved: number; // 存了幾篇
  failed: number;
}

interface JobContext extends LinksContext {
  ai_enabled: boolean;
  previous: { url: string; title: string; published_month: string | null }[];
}
interface SavedLink {
  url: string;
  title: string;
  published_month: string | null;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export async function runSeasonalLinksJobs(deps: SeasonalLinksDeps): Promise<SeasonalLinksSummary> {
  const summary: SeasonalLinksSummary = { claimed: 0, reused: 0, searched: 0, saved: 0, failed: 0 };
  const call = async (fn: string, args: Record<string, unknown>) => {
    const { data, error } = await deps.rpc(fn, args);
    if (error) throw new Error(`${fn}:${error.code ?? 'unknown'}`);
    return data;
  };

  // 一次領一樣，時間不夠時剩下的留在佇列裡，下一分鐘再做。
  // 失敗的會往後延才重試，所以同一次執行不會領到同一個
  while (summary.claimed < MAX_PER_RUN && deps.now() - deps.startedAt < START_BEFORE_MS) {
    const claimed = await deps.rpc('claim_background_jobs', { p_kind: 'seasonal_links', p_limit: 1 });
    if (claimed.error) {
      console.error('background-jobs: claim seasonal_links failed', claimed.error.code ?? 'unknown');
      break;
    }
    const job = (claimed.data as { id: string }[])[0];
    if (!job) break;
    summary.claimed++;
    let code: string;
    try {
      const raw = await call('seasonal_links_context', { p_job: job.id });
      if (!isObject(raw)) throw new Error('bad_context');
      const save = async (links: SavedLink[]) => {
        summary.saved += Number(await call('complete_seasonal_links', { p_job: job.id, p_links: links }));
      };
      if (raw.exists === true) {
        await save([]);
        continue;
      }
      if (typeof raw.name !== 'string' || !Array.isArray(raw.aliases) || !Array.isArray(raw.previous) || !Array.isArray(raw.hidden)) throw new Error('bad_context');
      const ctx = raw as unknown as JobContext;
      const result = await findLinks(deps, ctx);
      if (typeof result !== 'string') {
        await save(result.links);
        if (result.searched) summary.searched++;
        else summary.reused++;
        continue;
      }
      code = result;
    } catch (e) {
      code = e instanceof UpstreamError ? 'upstream_error' : e instanceof Error ? e.message : 'exception';
    }
    console.error('background-jobs: seasonal_links failed', code.slice(0, 80));
    const failed = await deps.rpc('fail_background_job', { p_id: job.id, p_code: code.slice(0, 40), p_retry: true });
    if (failed.error) console.error('background-jobs: fail_background_job failed');
    summary.failed++;
  }
  return summary;
}

// 回傳要存的文章，或失敗代號
async function findLinks(deps: SeasonalLinksDeps, raw: JobContext): Promise<{ links: SavedLink[]; searched: boolean } | string> {
  // 以前存進來、標題是網址的不沿用
  const ctx = { ...raw, previous: raw.previous.filter((p) => !isUrlTitle(p.title)) };
  const reuse = (links: SavedLink[]) => ({ links: links.slice(0, MAX_LINKS), searched: false });
  // 排了之後 AI 才關掉：照樣沿用，不檢查
  if (!ctx.ai_enabled) return reuse(ctx.previous);

  const opened = new Map<string, Opened>();
  const openAll = async <T extends { url: string }>(links: T[]): Promise<T[]> => {
    await Promise.all(links.map(async (l) => {
      const key = urlKey(l.url) ?? l.url;
      if (!opened.has(key)) opened.set(key, await deps.open(l.url));
    }));
    return links.filter((l) => !opened.get(urlKey(l.url) ?? l.url)!.gone);
  };
  const stored = new Map(ctx.previous.map((p) => [urlKey(p.url) ?? p.url, p.published_month]));
  const withMonth = (l: { url: string; title: string }): SavedLink => {
    const key = urlKey(l.url) ?? l.url;
    return { url: l.url, title: l.title, published_month: opened.get(key)?.month ?? stored.get(key) ?? null };
  };

  const alive = await openAll(ctx.previous);
  if (alive.length >= MAX_LINKS) return reuse(alive.map(withMonth));

  const config = AI_TASKS.seasonal_links;
  const protection = createProtection(deps.rpc);
  const verdict = await protection.guard!({
    userId: null, task: 'seasonal_links', config, ctx: { status: 'active', ai_paused: false, plan: 'free', ai_enabled: true },
  });
  if (verdict === 'budget_exhausted') return reuse(ctx.previous);
  if (typeof verdict === 'string') return verdict;

  const input: LinksContext = { ...ctx, previous: alive };
  const request = buildLinksRequest(input, verdict?.config ?? config);
  const signal = AbortSignal.timeout(SEARCH_MS);
  const began = deps.now();
  let spent: LinksTurn | null = null;
  let turn: LinksTurn;
  try {
    turn = await runLinksTurn((req) => deps.send(req, signal), request, (t) => (spent = t));
  } finally {
    // 接著送的那一次失敗時，前面花的也要記
    const used = spent as LinksTurn | null;
    if (used) {
      await protection.onUsage!({
        userId: null, task: 'seasonal_links', model: used.model, usage: used.usage, extraUsd: used.searches * SEARCH_USD,
        ok: used.stopReason === 'end_turn', latencyMs: deps.now() - began, inputHash: await hashInput(request.messages), inputRatio: null,
      });
    }
  }

  const urls = readUrls(turn);
  if (!urls) {
    if (turn.stopReason === 'refusal') return 'refused';
    if (turn.stopReason === 'max_tokens') return 'truncated';
    await recordOutcome(deps.rpc, null, 'seasonal_links', 'blocked');
    return 'invalid_output';
  }
  const { results, errors } = readSearches(turn.blocks);
  const { links, rejected } = checkLinks(input, results, urls);
  const kept = await openAll(links);
  // 搜尋工具壞掉時回應仍是正常的，AI 只會回空的清單。什麼都沒搜到就晚點再試，不當成「沒有合適的文章」；
  // 用完搜尋次數（max_uses_exceeded）不是壞掉，再試也一樣
  if (kept.length === 0 && results.length === 0 && errors.some((e) => e !== 'max_uses_exceeded')) return 'search_failed';
  await recordOutcome(deps.rpc, null, 'seasonal_links', rejected.length > 0 || kept.length < links.length ? 'rewritten' : 'passed');
  return { links: kept.map(withMonth), searched: true };
}
