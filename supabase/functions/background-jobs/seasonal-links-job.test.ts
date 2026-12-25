import { assert, assertEquals } from 'jsr:@std/assert@1';
import { UpstreamError } from '../_shared/ai/pipeline.ts';
import type { FetchDeps } from '../link/ssrf.ts';
import type { LinksRequest, LinksResponse } from './seasonal-links.ts';
import { type Opened, openArticle, readPublishedMonth, runSeasonalLinksJobs } from './seasonal-links-job.ts';

// ---------------------------------------------------------------------------
// 打開文章
// ---------------------------------------------------------------------------
const A = 'https://www.agriharvest.tw/archives/1';
const html = (head: string) => new Response(`<html><head>${head}</head></html>`, { headers: { 'content-type': 'text/html; charset=utf-8' } });
function web(pages: Record<string, () => Response>): FetchDeps & { asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    resolve: () => Promise.resolve(['1.1.1.1']),
    fetch: (url) => {
      asked.push(url);
      const page = pages[url];
      return page ? Promise.resolve(page()) : Promise.reject(new TypeError('connection'));
    },
  };
}
const status = (n: number) => () => new Response(null, { status: n });
const redirect = (location: string) => () => new Response(null, { status: 302, headers: { location } });

Deno.test('打開：404、410 是不存在；擋程式、暫時出錯、連不上都當作還在', async () => {
  for (const [code, gone] of [[404, true], [410, true], [403, false], [429, false], [500, false], [503, false]] as const) {
    assertEquals(await openArticle(A, web({ [A]: status(code) })), { gone, month: null }, String(code));
  }
  assertEquals(await openArticle(A, web({})), { gone: false, month: null });
  const slow: FetchDeps = { resolve: () => Promise.resolve(['1.1.1.1']), fetch: (_u, { signal }) => new Promise((_, no) => signal.addEventListener('abort', () => no(signal.reason))) };
  const keepAlive = setTimeout(() => {}, 1000);
  assertEquals(await openArticle(A, slow, 10), { gone: false, month: null });
  clearTimeout(keepAlive);
});

Deno.test('打開：轉址到名單內的跟過去，名單外的不連過去也不收', async () => {
  const inside = web({ [A]: redirect('/archives/2'), 'https://www.agriharvest.tw/archives/2': () => html('<meta property="article:published_time" content="2025-03-31T20:00:00+00:00">') });
  assertEquals(await openArticle(A, inside), { gone: false, month: '2025-04' });
  const outside = web({ [A]: redirect('https://example.com/'), 'https://example.com/': () => html('') });
  assertEquals(await openArticle(A, outside), { gone: true, month: null });
  assertEquals(outside.asked, [A]);
  const missing = web({ [A]: redirect('/gone'), 'https://www.agriharvest.tw/gone': status(404) });
  assertEquals((await openArticle(A, missing)).gone, true);
});

Deno.test('打開：網域指到內部位址的不連、不收；解析不到當作暫時的', async () => {
  const inner = { ...web({ [A]: () => html('') }), resolve: () => Promise.resolve(['10.0.0.1']) };
  assertEquals((await openArticle(A, inner)).gone, true);
  assertEquals(inner.asked, []);
  assertEquals((await openArticle(A, { ...inner, resolve: () => Promise.resolve([]) })).gone, false);
});

Deno.test('打開：不是網頁的（PDF）不讀年月', async () => {
  const pdf = web({ [A]: () => new Response('"datePublished":"2025-01-01"', { headers: { 'content-type': 'application/pdf' } }) });
  assertEquals(await openArticle(A, pdf), { gone: false, month: null });
});

Deno.test('年月：只認文章標的發佈時間', () => {
  const now = new Date('2026-12-25T00:00:00Z');
  const read = (s: string) => readPublishedMonth(s, now);
  assertEquals(read('<meta content="2026-03-01T08:00:00+08:00" property="article:published_time" />'), '2026-03');
  assertEquals(read('<meta itemprop="datePublished" content="2024/7/2">'), '2024-07');
  assertEquals(read('<script type="application/ld+json">{"@type":"Article","datePublished": "2023-12-31 09:00:00"}</script>'), '2023-12');
  assertEquals(read('<meta property="article:published_time" content="壞掉的"><script>{"datePublished":"2022-01-05"}</script>'), '2022-01');
  for (const s of ['<meta property="article:modified_time" content="2026-03-01">', '<time datetime="2026-03-01">', '<meta name="datePublished" content="2027-05-01">', '<meta name="datePublished" content="0001-01-01">', '<meta name="datePublished" content="2025-13-01">', '']) {
    assertEquals(read(s), null, s);
  }
});

// ---------------------------------------------------------------------------
// 處理任務（假的資料庫、假的 Claude、假的網頁）
// ---------------------------------------------------------------------------
const url = (n: number) => `https://www.agriharvest.tw/archives/${n}`;
const prev = (n: number, month: string | null = null) => ({ url: url(n), title: `舊 ${n}`, published_month: month });
const CTX = { exists: false, ai_enabled: true, name: '茼蒿', aliases: [], group: 'vegetable', month: 1, previous: [] as unknown[], hidden: [] as string[] };
const reply = (urls: number[], over: Partial<LinksResponse> = {}): LinksResponse => ({
  model: 'claude-sonnet-5-5', stop_reason: 'end_turn',
  content: [
    { type: 'web_search_tool_result', content: [11, 12, 13].map((n) => ({ url: url(n), title: `新 ${n} - 農傳媒` })) },
    { type: 'text', text: JSON.stringify({ schemaVersion: 1, urls: urls.map(url) }) },
  ],
  usage: { input_tokens: 10_000, output_tokens: 100, server_tool_use: { web_search_requests: 1 } },
  ...over,
});

function setup(over: { ctx?: Record<string, unknown>; replies?: (LinksResponse | Error)[]; pages?: Record<number, Opened>; guard?: unknown; jobs?: number; tick?: number } = {}) {
  const calls: { fn: string; args: Record<string, unknown> }[] = [];
  const sent: LinksRequest[] = [];
  const opened: string[] = [];
  let left = over.jobs ?? 1;
  let clock = 0;
  const run = () =>
    runSeasonalLinksJobs({
      rpc: (fn, args) => {
        calls.push({ fn, args });
        const data = fn === 'claim_background_jobs' ? (left-- > 0 ? [{ id: `j${left}` }] : [])
          : fn === 'seasonal_links_context' ? { ...CTX, ...over.ctx }
          : fn === 'ai_guard_check' ? over.guard ?? { verdict: 'ok', degraded: true }
          : fn === 'complete_seasonal_links' ? (args.p_links as unknown[]).length : null;
        return Promise.resolve({ data, error: null });
      },
      send: (req) => {
        sent.push(req);
        const r = over.replies?.[sent.length - 1];
        if (!r) throw new Error('不該叫 Claude');
        return r instanceof Error ? Promise.reject(r) : Promise.resolve(r);
      },
      open: (u) => {
        opened.push(u);
        return Promise.resolve(over.pages?.[Number(u.split('/').at(-1))] ?? { gone: false, month: null });
      },
      now: () => (clock += over.tick ?? 0),
      startedAt: 0,
    });
  const of = (fn: string) => calls.filter((c) => c.fn === fn).map((c) => c.args);
  return { run, of, sent, opened };
}
const GONE = { gone: true, month: null };

Deno.test('上個月的還有 3 篇打得開：沿用，不叫 AI、不查預算', async () => {
  const s = setup({ ctx: { previous: [prev(1, '2025-01'), prev(2), prev(3)] }, pages: { 2: { gone: false, month: '2024-05' } } });
  assertEquals(await s.run(), { claimed: 1, reused: 1, searched: 0, saved: 3, failed: 0 });
  assertEquals(s.of('complete_seasonal_links')[0].p_links, [prev(1, '2025-01'), prev(2, '2024-05'), prev(3)]);
  assertEquals([s.sent.length, s.of('ai_guard_check').length], [0, 0]);
});

Deno.test('不到 3 篇：只把還在的給 AI，存檢查過、打得開的；搜尋費算進費用', async () => {
  const s = setup({
    ctx: { previous: [prev(1, '2025-01'), prev(2), prev(3)] }, replies: [reply([11, 1, 12])], pages: { 2: GONE, 11: { gone: false, month: '2026-03' }, 12: GONE },
  });
  assertEquals(await s.run(), { claimed: 1, reused: 0, searched: 1, saved: 2, failed: 0 });
  assertEquals(s.of('complete_seasonal_links')[0].p_links, [{ url: url(11), title: '新 11', published_month: '2026-03' }, prev(1, '2025-01')]);
  const text = String(s.sent[0].messages[0].content);
  assert(text.includes(url(1)) && !text.includes(url(2)), '不存在的不給 AI');
  assertEquals(s.opened.length, 5, '同一篇只打開一次');
  assertEquals(s.sent[0].model, 'claude-sonnet-5-5', '預算 80% 也不降級');
  const usage = s.of('ai_record_usage');
  assertEquals(usage.map((u) => [u.p_user, u.p_task, u.p_ok]), [[null, 'seasonal_links', true]]);
  assertEquals(Number((usage[0].p_cost_usd as number).toFixed(6)), 0.031); // token 0.021 + 搜尋 0.01
  assertEquals(s.of('ai_record_outcome').map((o) => o.p_outcome), ['rewritten']);
});

Deno.test('上個月的標題是網址：不沿用、不給 AI，重新找', async () => {
  const s = setup({ ctx: { previous: [prev(1), prev(2), { ...prev(3), title: 'https://www.agriharvest.tw/arch...' }] }, replies: [reply([1, 2, 11])] });
  assertEquals(await s.run(), { claimed: 1, reused: 0, searched: 1, saved: 3, failed: 0 });
  assertEquals(s.of('complete_seasonal_links')[0].p_links, [prev(1), prev(2), { url: url(11), title: '新 11', published_month: null }]);
  assert(!String(s.sent[0].messages[0].content).includes(url(3)));
});

Deno.test('沒有合適的：存空的，算完成', async () => {
  const s = setup({ replies: [reply([])] });
  assertEquals(await s.run(), { claimed: 1, reused: 0, searched: 1, saved: 0, failed: 0 });
  assertEquals(s.of('complete_seasonal_links')[0].p_links, []);
  assertEquals(s.of('ai_record_outcome').map((o) => o.p_outcome), ['passed']);
});

// 搜尋工具的錯誤放在正常的回應裡（HTTP 200、end_turn），AI 找不到東西就回空的清單
const searchError = (code: string) => ({ type: 'web_search_tool_result', content: { type: 'web_search_tool_result_error', error_code: code } });
const answer = (urls: number[]) => ({ type: 'text', text: JSON.stringify({ schemaVersion: 1, urls: urls.map(url) }) });

Deno.test('搜尋失敗、一篇都沒有：退回重試，不當成沒有合適的文章', async () => {
  for (const code of ['unavailable', 'too_many_requests']) {
    const s = setup({ ctx: { previous: [prev(1)] }, replies: [reply([], { content: [searchError(code), answer([])] })] });
    assertEquals(await s.run(), { claimed: 1, reused: 0, searched: 0, saved: 0, failed: 1 }, code);
    assertEquals(s.of('fail_background_job').map((f) => [f.p_code, f.p_retry]), [['search_failed', true]]);
    assertEquals([s.of('complete_seasonal_links').length, s.of('ai_record_usage').length], [0, 1], '不寫文章，花掉的照記');
  }
  const used = setup({ replies: [reply([], { content: [{ type: 'web_search_tool_result', content: [] }, searchError('max_uses_exceeded'), answer([])] })] });
  assertEquals((await used.run()).failed, 0, '只是用完搜尋次數，不重試');
});

Deno.test('搜尋失敗但還有文章可以放，或有一次搜尋成功：照常存', async () => {
  const kept = setup({ ctx: { previous: [prev(1)] }, replies: [reply([], { content: [searchError('unavailable'), answer([1])] })] });
  assertEquals(await kept.run(), { claimed: 1, reused: 0, searched: 1, saved: 1, failed: 0 });
  const found = { type: 'web_search_tool_result', content: [{ url: url(11), title: '新 11' }] };
  const partial = setup({ replies: [reply([], { content: [found, searchError('max_uses_exceeded'), answer([])] })] });
  assertEquals(await partial.run(), { claimed: 1, reused: 0, searched: 1, saved: 0, failed: 0 }, '搜到了但都不合適');
});

Deno.test('AI 關閉或預算用完：沿用上個月的，不叫 AI', async () => {
  const off = setup({ ctx: { ai_enabled: false, previous: [prev(1)] } });
  assertEquals((await off.run()).reused, 1);
  assertEquals([off.opened.length, off.of('complete_seasonal_links')[0].p_links], [0, [prev(1)]]);
  const broke = setup({ ctx: { previous: [prev(1)] }, guard: { verdict: 'budget_exhausted', degraded: true } });
  assertEquals((await broke.run()).reused, 1);
  assertEquals([broke.sent.length, broke.of('complete_seasonal_links')[0].p_links], [0, [prev(1)]]);
});

Deno.test('這個月已經有文章：直接完成', async () => {
  const s = setup({ ctx: { exists: true } });
  assertEquals(await s.run(), { claimed: 1, reused: 0, searched: 0, saved: 0, failed: 0 });
  assertEquals(s.of('complete_seasonal_links').length, 1);
});

Deno.test('失敗：退回重試，不寫文章；花掉的照記', async () => {
  const cases: [(LinksResponse | Error)[], string, number][] = [
    [[new UpstreamError('claude')], 'upstream_error', 0],
    [[reply([], { stop_reason: 'pause_turn' }), new UpstreamError('claude')], 'upstream_error', 1],
    [[reply([], { content: [{ type: 'text', text: '找不到' }] })], 'invalid_output', 1],
    [[reply([], { stop_reason: 'refusal' })], 'refused', 1],
    [[reply([], { stop_reason: 'max_tokens' })], 'truncated', 1],
  ];
  for (const [replies, code, records] of cases) {
    const s = setup({ replies });
    assertEquals((await s.run()).failed, 1, code);
    assertEquals(s.of('fail_background_job').map((f) => [f.p_code, f.p_retry]), [[code, true]]);
    assertEquals([s.of('complete_seasonal_links').length, s.of('ai_record_usage').length], [0, records], code);
  }
});

Deno.test('一樣失敗不影響下一樣；一次最多 4 樣，時間到就不再開始', async () => {
  const mixed = setup({ jobs: 2, replies: [new UpstreamError('claude'), reply([11])] });
  assertEquals(await mixed.run(), { claimed: 2, reused: 0, searched: 1, saved: 1, failed: 1 });
  assertEquals((await setup({ jobs: 9, ctx: { exists: true } }).run()).claimed, 4);
  assertEquals((await setup({ jobs: 9, ctx: { exists: true }, tick: 15_000 }).run()).claimed, 2);
});
