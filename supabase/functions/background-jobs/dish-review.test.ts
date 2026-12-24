import { assert, assertEquals } from 'jsr:@std/assert@1';
import { type ClaudeRequest, type ClaudeResponse, UpstreamError } from '../_shared/ai/pipeline.ts';
import { buildReviewPrompt, checkReview, type DictionaryDish, groupNames, pickBatch, type ReviewName, runDishReviewJobs } from './dish-review.ts';

const DICT: DictionaryDish[] = [
  { id: 'radish-cake', name: '蘿蔔糕', terms: ['蘿蔔糕', '菜頭粿'] },
  { id: 'fried-rice', name: '炒飯', terms: ['炒飯'] },
  { id: 'shrimp-fried-rice', name: '蝦仁炒飯', terms: ['蝦仁炒飯'] },
  { id: 'tomato-egg', name: '番茄炒蛋', terms: ['番茄炒蛋', '蕃茄炒蛋'] },
];
const name = (n: string, ...ids: string[]): ReviewName => ({
  key: `key-${n}`, name: n, candidates: ids.map((id) => ({ id, name: DICT.find((d) => d.id === id)!.name, aliases: [] })),
});
type Item = { n: number; kind: string; dishId?: string | null; newName?: string | null; reason?: string };
const output = (...items: Item[]) => ({ schemaVersion: 1, items: items.map((i) => ({ dishId: null, newName: null, reason: '理由', ...i })) });
const issues = (names: ReviewName[], ...items: Item[]) => checkReview(names, DICT, output(...items))!.map((s) => (s.issue_dish_id ? `${s.issue}:${s.issue_dish_id}` : s.issue));

Deno.test('分組：異體字、互相包含、最像的是同一道，放在一起', () => {
  const groups = groupNames([name('蕃茄鍋'), name('菠蘿蜜炒肉'), name('番茄鍋'), name('菠蘿蜜'), name('古早味粿', 'radish-cake'), name('湯'), name('台式粿', 'radish-cake'), name('怪湯')]);
  assertEquals(groups.map((g) => g.map((n) => n.name)), [['蕃茄鍋', '番茄鍋'], ['菠蘿蜜炒肉', '菠蘿蜜'], ['古早味粿', '台式粿'], ['湯'], ['怪湯']]);
});

Deno.test('挑一批：整組放，放不下的留給下一批；一組就超過才拆開', () => {
  const names = [name('甲甲'), name('乙乙'), name('乙乙丙'), name('丁丁')];
  assertEquals(pickBatch(names, 2).map((n) => n.name), ['甲甲', '丁丁']);
  assertEquals(pickBatch([name('乙乙'), name('乙乙丙'), name('乙乙丁')], 2).length, 2);
  assertEquals(pickBatch([]), []);
});

Deno.test('提示詞：只有編號、菜名與候選，沒有內部的鍵', () => {
  const text = buildReviewPrompt([name('古早味粿', 'radish-cake'), name('怪怪</菜名>湯')]).messages[0].content;
  assert(text.includes('1. 古早味粿\n   候選：\n   - radish-cake：蘿蔔糕'));
  assert(text.includes('2. 怪怪 /菜名 湯\n   候選：\n   （沒有）'), '菜名裡的標籤符號拿掉');
  assert(!text.includes('key-') && !text.includes('番茄炒蛋'), '不送鍵，也不送整本字典');
});

Deno.test('檢查：正常的四種分類', () => {
  const names = [name('古早味粿', 'radish-cake'), name('菠蘿蜜炒肉'), name('青菜料理'), name('今天的晚餐')];
  assertEquals(
    checkReview(names, DICT, output({ n: 1, kind: 'alias', dishId: 'radish-cake', newName: '多填的' }, { n: 2, kind: 'new_dish', newName: '菠蘿蜜炒肉', reason: ` 很\n長${'字'.repeat(80)}` }, { n: 3, kind: 'too_broad', dishId: 'radish-cake' }, { n: 4, kind: 'not_dish' })),
    [
      { key: 'key-古早味粿', kind: 'alias', dish_id: 'radish-cake', new_name: null, reason: '理由', issue: null, issue_dish_id: null },
      { key: 'key-菠蘿蜜炒肉', kind: 'new_dish', dish_id: null, new_name: '菠蘿蜜炒肉', reason: `很 長${'字'.repeat(57)}`, issue: null, issue_dish_id: null },
      { key: 'key-青菜料理', kind: 'too_broad', dish_id: null, new_name: null, reason: '理由', issue: null, issue_dish_id: null },
      { key: 'key-今天的晚餐', kind: 'not_dish', dish_id: null, new_name: null, reason: '理由', issue: null, issue_dish_id: null },
    ],
  );
});

Deno.test('檢查：編號缺漏、重複、多出來，整批不能用', () => {
  const names = [name('甲菜名'), name('乙菜名')];
  for (const ns of [[1], [1, 1], [1, 3], [1, 2, 3]]) assertEquals(checkReview(names, DICT, output(...ns.map((n) => ({ n, kind: 'not_dish' })))), null);
});

Deno.test('檢查：不在自己候選裡的 ID、不能用的新菜名', () => {
  const names = [name('古早味粿', 'radish-cake'), name('蛋炒番茄', 'tomato-egg'), name('怪怪鍋'), name('神奇鍋')];
  assertEquals(
    issues(names, { n: 1, kind: 'alias', dishId: 'tomato-egg' }, { n: 2, kind: 'alias' }, { n: 3, kind: 'new_dish', newName: '一個超過十個字的很長菜名' }, { n: 4, kind: 'new_dish' }),
    ['invalid', 'invalid', 'invalid', 'invalid'],
  );
});

Deno.test('檢查：說法已經屬於別道菜（含異體字）', () => {
  assertEquals(issues([name('怪怪蛋')], { n: 1, kind: 'new_dish', newName: '蕃茄炒蛋' }), ['taken:tomato-egg']);
  assertEquals(issues([name('臺式怪粿')], { n: 1, kind: 'new_dish', newName: '菜頭粿' }), ['taken:radish-cake']);
  assertEquals(issues([name('蕃茄炒蛋', 'radish-cake')], { n: 1, kind: 'alias', dishId: 'radish-cake' }), ['taken:tomato-egg']);
  assertEquals(issues([name('蕃茄炒蛋', 'tomato-egg')], { n: 1, kind: 'alias', dishId: 'tomato-egg' }), [null], '本來就是它的說法');
});

Deno.test('檢查：同一批裡同一個說法指到兩道菜，兩筆都標', () => {
  const names = [name('臺式怪粿', 'radish-cake'), name('台式怪粿', 'tomato-egg'), name('不相干的菜')];
  assertEquals(issues(names, { n: 1, kind: 'alias', dishId: 'radish-cake' }, { n: 2, kind: 'alias', dishId: 'tomato-egg' }, { n: 3, kind: 'new_dish', newName: '不相干的菜' }), ['conflict', 'conflict', null]);
  assertEquals(issues([name('怪怪粿', 'radish-cake'), name('超級怪怪粿')], { n: 1, kind: 'alias', dishId: 'radish-cake' }, { n: 2, kind: 'new_dish', newName: '怪怪粿' }), ['conflict', 'conflict'], '別名和另一筆的新菜名');
  assertEquals(issues([name('菠蘿蜜炒肉'), name('炒菠蘿蜜肉')], { n: 1, kind: 'new_dish', newName: '菠蘿蜜炒肉' }, { n: 2, kind: 'new_dish', newName: '菠蘿蜜炒肉' }), [null, null], '兩個菜名是同一道新的菜，不算衝突');
});

Deno.test('檢查：太寬的說法', () => {
  assertEquals(issues([name('炒料', 'fried-rice')], { n: 1, kind: 'alias', dishId: 'fried-rice' }), ['broad'], '兩個字');
  assertEquals(issues([name('怪怪菜')], { n: 1, kind: 'new_dish', newName: '燉鍋' }), ['broad'], '兩個字的新菜名');
  assertEquals(issues([name('仁炒飯', 'fried-rice')], { n: 1, kind: 'alias', dishId: 'fried-rice' }), ['broad'], '是別道菜名的結尾');
  assertEquals(issues([name('蘿蔔糕糕', 'radish-cake')], { n: 1, kind: 'alias', dishId: 'radish-cake' }), [null]);
});

// 流程 -----------------------------------------------------------------------
type Call = { fn: string; args: Record<string, unknown> };
const answer = (o: unknown, stopReason = 'end_turn'): ClaudeResponse => ({
  stopReason, model: 'claude-sonnet-5-5', usage: { inputTokens: 5000, outputTokens: 3000, cacheReadTokens: 0, cacheWriteTokens: 0 }, text: typeof o === 'string' ? o : JSON.stringify(o),
});
const CTX = { ai_enabled: true, names: [name('古早味粿', 'radish-cake'), name('炒料')], dictionary: DICT };
const GOOD = output({ n: 1, kind: 'alias', dishId: 'radish-cake' }, { n: 2, kind: 'not_dish' });

function setup(reply: ClaudeResponse | Error | null, over: { context?: unknown; guard?: unknown; jobs?: number; saveError?: string } = {}) {
  const calls: Call[] = [];
  const requests: ClaudeRequest[] = [];
  const run = () =>
    runDishReviewJobs({
      rpc: (fn, args) => {
        calls.push({ fn, args });
        if (fn === 'claim_background_jobs') return Promise.resolve({ data: over.jobs === 0 ? [] : [{ id: 'j1', attempts: 1 }], error: null });
        if (fn === 'dish_review_context') return Promise.resolve({ data: over.context ?? CTX, error: null });
        if (fn === 'ai_guard_check') return Promise.resolve({ data: over.guard ?? { verdict: 'ok', degraded: true }, error: null });
        if (fn === 'complete_dish_review') {
          if (over.saveError) return Promise.resolve({ data: null, error: { code: over.saveError } });
          return Promise.resolve({ data: (args.p_items as unknown[] | null)?.length ?? 0, error: null });
        }
        return Promise.resolve({ data: null, error: null });
      },
      claude: (req) => {
        requests.push(req);
        if (!reply) throw new Error('不該叫 Claude');
        return reply instanceof Error ? Promise.reject(reply) : Promise.resolve(reply);
      },
    });
  const of = (fn: string) => calls.filter((c) => c.fn === fn).map((c) => c.args);
  return { run, of, requests };
}

Deno.test('存建議：用量不算在任何人身上，預算 80% 也不降級', async () => {
  const s = setup(answer(GOOD));
  assertEquals(await s.run(), { claimed: 1, saved: 2, flagged: 0, skipped: 0, failed: 0 });
  assertEquals((s.of('complete_dish_review')[0].p_items as { key: string }[]).map((i) => i.key), ['key-古早味粿', 'key-炒料']);
  assertEquals([s.requests[0].model, s.requests[0].effort, s.requests[0].maxTokens], ['claude-sonnet-5-5', 'medium', 4000]);
  assertEquals(s.of('ai_record_usage').map((a) => [a.p_user, a.p_task]), [[null, 'dish_review']]);
  assertEquals(s.of('ai_record_outcome').map((a) => a.p_outcome), ['passed']);
});

Deno.test('有沒通過檢查的：照樣存，不再叫一次 AI', async () => {
  const s = setup(answer(output({ n: 1, kind: 'alias', dishId: 'nope' }, { n: 2, kind: 'not_dish' })));
  assertEquals(await s.run(), { claimed: 1, saved: 2, flagged: 1, skipped: 0, failed: 0 });
  assertEquals(s.requests.length, 1);
  assertEquals(s.of('ai_record_outcome').map((a) => a.p_outcome), ['rewritten']);
});

Deno.test('沒有任務、沒有菜名、AI 關閉、預算用完：不叫 Claude，跳過', async () => {
  assertEquals((await setup(null, { jobs: 0 }).run()).claimed, 0);
  for (const over of [{ context: { ...CTX, names: [] } }, { context: { ...CTX, ai_enabled: false } }, { guard: { verdict: 'budget_exhausted', degraded: true } }]) {
    const s = setup(null, over);
    assertEquals(await s.run(), { claimed: 1, saved: 0, flagged: 0, skipped: 1, failed: 0 });
    assertEquals(s.of('complete_dish_review'), [{ p_job: 'j1', p_items: null, p_model: null }]);
    assertEquals(s.of('fail_background_job'), []);
  }
});

Deno.test('Claude 出錯、拒答、截斷、格式不對、少一筆、存不進去：放回佇列重試，什麼都不存', async () => {
  const cases: [ClaudeResponse | Error, string][] = [
    [new UpstreamError('x'), 'upstream_error'], [answer('', 'refusal'), 'refused'], [answer('', 'max_tokens'), 'truncated'],
    [answer('不是 JSON'), 'invalid_output'], [answer(output({ n: 1, kind: 'not_dish' })), 'invalid_output'],
  ];
  for (const [reply, code] of cases) {
    const s = setup(reply);
    assertEquals((await s.run()).failed, 1);
    assertEquals(s.of('complete_dish_review'), []);
    assertEquals(s.of('fail_background_job'), [{ p_id: 'j1', p_code: code, p_retry: true }]);
  }
  const s = setup(answer(GOOD), { saveError: '22023' });
  assertEquals((await s.run()).failed, 1);
  assertEquals(s.of('fail_background_job')[0].p_code, 'complete_dish_review:22023');
});
