import { assert, assertEquals } from 'jsr:@std/assert@1';
import { type ClaudeRequest, type ClaudeResponse, UpstreamError } from '../_shared/ai/pipeline.ts';
import { buildSeasonalPrompt, checkDraft, type Draft, runSeasonalDraftJobs, type SeasonalContext } from './seasonal.ts';

const CTX: SeasonalContext = {
  year: 2027,
  month: 2,
  ai_enabled: true,
  holidays: [
    { name: '立春', date: '2027-02-04', summary: '春天從這天算起。', dishes: ['潤餅'] },
    { name: '除夕', date: '2027-02-05', summary: '一家人圍爐，魚留一點不吃完。', dishes: ['火鍋'] },
    { name: '春節', date: '2027-02-06', summary: '農曆正月初一，桌上每一樣都有好意思。', dishes: ['年糕'] },
    { name: '元宵', date: '2027-02-20', summary: '一年的第一個月圓。', dishes: ['湯圓'] },
  ],
  long_weekends: [{ start: '2027-02-27', end: '2027-03-01', notes: ['和平紀念日'] }],
  items: [
    { name: '大白菜', group: 'vegetable', origin: '雲林', note: '天冷才甜。' },
    { name: '芥菜', group: 'vegetable', note: '微微的苦，煮久了會回甘。' },
    { name: '草莓', group: 'fruit' },
  ],
  greeting: '天還冷著，廚房裡冒著熱氣。',
  previous: { title: '最冷的時候', body: '小寒過後，蜜棗正好。' },
  known_terms: ['大白菜', '白菜', '芥菜', '草莓', '文旦', '蜜棗', '薑母鴨', '湯圓', '芝麻湯圓', '潤餅', '火鍋', '年糕', '立春', '除夕', '春節', '元宵', '冬至', '小寒'],
};
const GOOD: Draft = { title: '年到了，菜也甜了', body: '立春一到，春天就算開始了。5 日除夕，一家人圍爐，魚留一點不吃完。市場上的大白菜天冷才甜，芥菜煮久了會回甘，草莓也正好。2 月 20 日元宵，吃一碗湯圓。' };
const check = (body: string, title = '二月') => checkDraft(CTX, { title, body });

Deno.test('檢查：都在資料裡的短文通過', () => {
  assertEquals(checkDraft(CTX, GOOD), []);
});

Deno.test('檢查：編造的食材、菜名、節氣、節日都擋下', () => {
  assertEquals(check('文旦正好。'), ['「文旦」不在這個月的資料裡']);
  assertEquals(check('煮一鍋薑母鴨。'), ['「薑母鴨」不在這個月的資料裡']);
  assertEquals(check('冬至的湯圓。'), ['「冬至」不在這個月的資料裡']);
  assertEquals(check('情人節快樂，草莓正好。'), ['「情人節」不在這個月的資料裡']);
  assertEquals(check('草莓正好。', '文旦來了'), ['「文旦」不在這個月的資料裡'], '標題也檢查');
  assertEquals(check('蜜棗正好。'), ['「蜜棗」不在這個月的資料裡'], '上一張提過的不算');
});

Deno.test('檢查：長的詞先比，不會被短的誤判', () => {
  assertEquals(check('大白菜正好。'), []);
  assertEquals(check('一碗芝麻湯圓。'), ['「芝麻湯圓」不在這個月的資料裡']);
});

Deno.test('檢查：日期要在資料裡，節日和日期要對得上', () => {
  assertEquals(check('2 月 4 日立春，二十日元宵，27 日開始連假，到 3 月 1 日。'), []);
  assertEquals(check('農曆正月初一，春節。'), []);
  assertEquals(check('2 月 14 日，草莓正好。'), ['日期「2月14日」不在這個月的資料裡']);
  assertEquals(check('十四日，草莓正好。'), ['日期「十四日」不在這個月的資料裡']);
  assertEquals(check('五月的草莓。'), ['日期「五月」不在這個月的資料裡']);
  assertEquals(check('4 日除夕，一家人圍爐。'), ['除夕是 2 月 5 日，日期寫錯了']);
  assertEquals(check('草莓一斤 80 元。'), ['數字「80」不在這個月的資料裡']);
});

Deno.test('檢查：催促的字眼', () => {
  for (const [body, word] of [['快去買芥菜。', '快'], ['草莓一定要吃。', '一定要'], ['草莓別錯過。', '錯過'], ['記得買芥菜。', '記得'], ['趕緊買草莓。', '趕緊']]) {
    assertEquals(check(body), [`有催促的字眼「${word}」`]);
  }
  assertEquals(check('年快到了，早晚涼快，新年快樂。'), [], '不是催促的「快」');
});

Deno.test('檢查：頻率、天數、百分比', () => {
  assertEquals(check('三天連假。'), ['不要寫天數或次數（「三天」）']);
  assertEquals(check('每天一碗湯圓。'), ['不要寫頻率（「每天」）']);
  assertEquals(check('天天吃草莓。'), ['不要寫頻率（「天天」）']);
  assertEquals(check('草莓甜了八成。'), ['不要寫百分比（「八成」）']);
  assertEquals(check('天氣一天天變暖，一天比一天舒服，第二個星期日也是。'), []);
});

Deno.test('檢查：字數上限與空白', () => {
  assertEquals(check('草莓。'.repeat(50)), []);
  assertEquals(check(`${'草莓。'.repeat(50)}甜`), ['短文 151 個字，超過 150 個字']);
  assertEquals(check('草莓。', '甜'.repeat(20)), []);
  assertEquals(check('草莓。', '甜'.repeat(21)), ['標題 21 個字，超過 20 個字']);
  assertEquals(check(''), ['標題和短文都要有文字']);
});

Deno.test('送給 AI 的：事實與上一張；檢查用的詞不送', () => {
  const p = buildSeasonalPrompt({ ctx: CTX });
  const user = p.messages[0].content;
  assert(user.includes('2 月 4 日 立春：春天從這天算起。應景菜：潤餅。'));
  assert(user.includes('2 月 27 日到 3 月 1 日（和平紀念日）'));
  assert(user.includes('大白菜（雲林）：天冷才甜。'));
  assert(user.includes('<上一張>\n標題：最冷的時候'));
  assert(user.includes('<問候語>\n天還冷著，廚房裡冒著熱氣。\n</問候語>'));
  assert(!user.includes('文旦') && !user.includes('薑母鴨'));
});

// 流程 -----------------------------------------------------------------------
type Call = { fn: string; args: Record<string, unknown> };
const USAGE = { inputTokens: 3000, outputTokens: 500, cacheReadTokens: 0, cacheWriteTokens: 0 };
const answer = (d: Draft | string, stopReason = 'end_turn'): ClaudeResponse => ({
  stopReason, model: 'claude-sonnet-5-5', usage: USAGE, text: typeof d === 'string' ? d : JSON.stringify({ schemaVersion: 1, ...d }),
});

function setup(replies: (ClaudeResponse | Error)[], over: { context?: unknown; guard?: unknown; attempts?: number; jobs?: number; saveError?: string } = {}) {
  const calls: Call[] = [];
  const requests: ClaudeRequest[] = [];
  const run = () =>
    runSeasonalDraftJobs({
      rpc: (fn, args) => {
        calls.push({ fn, args });
        if (fn === 'claim_background_jobs') return Promise.resolve({ data: over.jobs === 0 ? [] : [{ id: 'j1', attempts: over.attempts ?? 1 }], error: null });
        if (fn === 'seasonal_draft_context') return Promise.resolve({ data: over.context ?? CTX, error: null });
        if (fn === 'ai_guard_check') return Promise.resolve({ data: over.guard ?? { verdict: 'ok', degraded: true }, error: null });
        if (fn === 'complete_seasonal_draft') {
          if (over.saveError) return Promise.resolve({ data: null, error: { code: over.saveError } });
          return Promise.resolve({ data: args.p_title === null ? 'template' : 'ai', error: null });
        }
        return Promise.resolve({ data: null, error: null });
      },
      claude: (req) => {
        requests.push(req);
        const r = replies.shift();
        if (!r) throw new Error('沒有準備這次的回應');
        return r instanceof Error ? Promise.reject(r) : Promise.resolve(r);
      },
    });
  const of = (fn: string) => calls.filter((c) => c.fn === fn).map((c) => c.args);
  return { run, of, requests };
}
const BAD: Draft = { title: '二月', body: '快去買文旦。' };

Deno.test('第一次就通過：存 AI 的文字，用量不算在任何人身上，預算 80% 也不降級', async () => {
  const s = setup([answer({ title: ` ${GOOD.title} `, body: GOOD.body.replace('。市場', '。\n市場') })]);
  assertEquals(await s.run(), { claimed: 1, ai: 1, template: 0, exists: 0, failed: 0 });
  assertEquals(s.of('complete_seasonal_draft'), [{ p_job: 'j1', p_title: GOOD.title, p_body: GOOD.body }]);
  assertEquals([s.requests[0].model, s.requests[0].effort, s.requests[0].maxTokens], ['claude-sonnet-5-5', 'medium', 1500]);
  assertEquals(s.of('ai_record_usage').map((a) => [a.p_user, a.p_task]), [[null, 'seasonal_card']]);
  assertEquals(s.of('ai_record_outcome').map((a) => a.p_outcome), ['passed']);
});

Deno.test('沒通過：帶著問題重寫一次', async () => {
  const s = setup([answer(BAD), answer(GOOD)]);
  assertEquals((await s.run()).ai, 1);
  const retry = s.requests[1].messages;
  assertEquals(retry.map((m) => m.role), ['user', 'assistant', 'user']);
  assert(retry[2].content.includes('「文旦」不在這個月的資料裡') && retry[2].content.includes('有催促的字眼「快」'));
  assertEquals(s.of('ai_record_outcome').map((a) => a.p_outcome), ['blocked', 'rewritten']);
});

Deno.test('兩次都沒通過、拒答、截斷、格式不對：改用程式版本', async () => {
  for (const replies of [[answer(BAD), answer(BAD)], [answer('', 'refusal'), answer('', 'max_tokens')], [answer('不是 JSON'), answer(BAD)]]) {
    const s = setup(replies);
    assertEquals((await s.run()).template, 1);
    assertEquals(s.requests.length, 2);
    assertEquals(s.of('complete_seasonal_draft'), [{ p_job: 'j1', p_title: null, p_body: null }]);
  }
});

Deno.test('AI 關閉、預算用完、沒有食材資料：不叫 Claude，直接用程式版本', async () => {
  for (const over of [{ context: { ...CTX, ai_enabled: false } }, { guard: { verdict: 'budget_exhausted', degraded: true } }, { context: { ...CTX, items: [] } }]) {
    const s = setup([], over);
    assertEquals((await s.run()).template, 1);
    assertEquals(s.requests.length, 0);
  }
});

Deno.test('已經有那一張：不叫 Claude，把任務結掉', async () => {
  const s = setup([], { context: { exists: true } });
  await s.run();
  assertEquals([s.requests.length, s.of('complete_seasonal_draft').length], [0, 1]);
});

Deno.test('Claude 連不上：退避重試，最後一次改用程式版本', async () => {
  const first = setup([new UpstreamError('x')]);
  assertEquals((await first.run()).failed, 1);
  assertEquals(first.of('fail_background_job'), [{ p_id: 'j1', p_code: 'upstream_error', p_retry: true }]);
  const last = setup([new UpstreamError('x')], { attempts: 5 });
  assertEquals((await last.run()).template, 1);
});

Deno.test('存不進去：任務重試；沒有任務就什麼都不做', async () => {
  const s = setup([answer(GOOD)], { saveError: 'XX000' });
  assertEquals((await s.run()).failed, 1);
  assertEquals(s.of('fail_background_job')[0].p_code, 'complete_seasonal_draft:XX000');
  const none = setup([], { jobs: 0 });
  assertEquals((await none.run()).claimed, 0);
});
