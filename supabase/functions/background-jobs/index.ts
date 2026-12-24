// background-jobs（16 第六、九節）：執行背景任務佇列。organize_cook（整理一筆紀錄，流程在 handle.ts）、
// seasonal_calendar（時節卡的日曆，calendar.ts）、seasonal_draft（時節卡的草稿，seasonal.ts）、seasonal_links（食材的延伸閱讀，seasonal-links-job.ts）與 dish_review（每月檢討字典，dish-review.ts）；compare_versions 在階段三接上。AI 呼叫用 ../_shared/ai/ 的共用程式。
// 只有資料庫排程（pg_cron + pg_net）呼叫：要帶 BACKGROUND_JOBS_TOKEN，不開放給使用者。
// 需要的環境變數：BACKGROUND_JOBS_TOKEN、ANTHROPIC_API_KEY（Supabase 的 secrets，不進儲存庫；日曆不需要）。
import Anthropic from 'npm:@anthropic-ai/sdk@1.5.0';
import { createClient } from 'npm:@supabase/supabase-js@2';
import { badRequestDetail, createClaude } from '../_shared/ai/claude.ts';
import { UpstreamError } from '../_shared/ai/pipeline.ts';
import type { Rpc } from '../_shared/ai/usage.ts';
import { denoResolver } from '../link/ssrf.ts';
import { safeEqual } from '../_shared/safe-equal.ts';
import { runCalendarJobs } from './calendar.ts';
import { runDishReviewJobs } from './dish-review.ts';
import { runOrganizeJobs } from './handle.ts';
import { runSeasonalDraftJobs } from './seasonal.ts';
import type { LinksRequest, LinksResponse } from './seasonal-links.ts';
import { openArticle, runSeasonalLinksJobs } from './seasonal-links-job.ts';

// 抓日曆的所有檔案合計最多這麼久，剩下的時間留給整理紀錄
const CALENDAR_FETCH_MS = 40_000;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

// 網路搜尋的請求：不自動重試，因為逾時的那一次可能已經收費；失敗的交給任務的退避重試
function createSearch(apiKey: string): (req: LinksRequest, signal: AbortSignal) => Promise<LinksResponse> {
  const client = new Anthropic({ apiKey, maxRetries: 0 });
  return async (req, signal) => {
    try {
      return (await client.messages.create(req as never, { signal })) as unknown as LinksResponse;
    } catch (e) {
      const status = e instanceof Anthropic.APIError ? e.status : undefined;
      console.error('ai: claude search failed', status ?? 'connection');
      if (status === 400) console.error('ai: claude 400 detail', JSON.stringify(badRequestDetail(e as InstanceType<typeof Anthropic.APIError>)));
      throw new UpstreamError('claude');
    }
  };
}

Deno.serve(async (req) => {
  const token = Deno.env.get('BACKGROUND_JOBS_TOKEN')?.trim();
  if (!token) return json({ error: 'not_configured' }, 500);
  const given = (req.headers.get('authorization') ?? '').replace(/^Bearer /i, '').trim();
  if (!safeEqual(given, token)) return json({ error: 'unauthorized' }, 401);
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  const url = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const apiKey = Deno.env.get('ANTHROPIC_API_KEY')?.trim();
  if (!url || !serviceKey) return json({ error: 'not_configured' }, 500);
  const client = createClient(url, serviceKey, { auth: { persistSession: false } });
  const rpc: Rpc = async (fn, args) => {
    const { data, error } = await client.rpc(fn, args);
    return { data, error: error ? { code: error.code } : null };
  };
  const startedAt = Date.now();

  try {
    const signal = AbortSignal.timeout(CALENDAR_FETCH_MS);
    const calendar = await runCalendarJobs({
      rpc,
      fetchBytes: async (target) => {
        const res = await fetch(target, { headers: { 'user-agent': 'calendar-fetch' }, signal });
        if (!res.ok) throw new Error(`http_${res.status}`);
        return new Uint8Array(await res.arrayBuffer());
      },
      wait: async () => {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        signal.throwIfAborted();
      },
    });
    if (!apiKey) return json({ error: 'not_configured', calendar }, 500);
    const claude = createClaude(apiKey);
    const seasonalLinks = await runSeasonalLinksJobs({
      rpc,
      send: createSearch(apiKey),
      open: (target) => openArticle(target, { fetch: (u, init) => fetch(u, init), resolve: denoResolver }),
      now: () => Date.now(),
      startedAt,
    });
    const seasonal = await runSeasonalDraftJobs({ rpc, claude });
    const dishReview = await runDishReviewJobs({ rpc, claude });
    const organize = await runOrganizeJobs({ rpc, claude, now: () => Date.now(), startedAt });
    const summary = { ...organize, calendar, seasonalLinks, seasonal, dishReview };
    console.log('background-jobs:', JSON.stringify(summary));
    return json(summary);
  } catch (e) {
    console.error('background-jobs: run failed', e instanceof Error ? e.message.slice(0, 80) : 'unknown');
    return json({ error: 'server_error' }, 500);
  }
});
