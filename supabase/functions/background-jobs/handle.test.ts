import { assert, assertEquals } from 'jsr:@std/assert@1';
import { UpstreamError, type ClaudeResponse } from '../_shared/ai/pipeline.ts';
import { DEADLINE_MS, runOrganizeJobs, secondsUntil, type JobsDeps } from './handle.ts';
import type { OrganizeContext } from './organize.ts';

const cand = (id: string, name: string) => ({ id, name, terms: [name] });
const CTX: OrganizeContext = {
  empty: false, user_id: 'u1', cook_id: 'c1', text_hash: 'h1',
  cook: { title: '滷肉飯', body: '這次少放糖。' }, ancestors: [], compare: [{ id: 'c0', title: '滷肉飯', body: '糖 2 大匙。' }], compare_ids: ['c0'],
  has_dish: false, dishes: [{ id: 'lu-rou-fan', name: '滷肉飯' }], ingredients: [cand('sugar', '糖')], techniques: [], equipment: [],
};
const AI_CTX = { status: 'active', ai_paused: false, plan: 'free', ai_enabled: true };
const USAGE = { inputTokens: 3000, outputTokens: 200, cacheReadTokens: 1500, cacheWriteTokens: 0 };

type Call = { fn: string; args: Record<string, unknown> };

function setup(over: { budget?: string; jobs?: number; context?: unknown; aiCtx?: unknown; guard?: unknown; complete?: string; claude?: () => Promise<ClaudeResponse>; clock?: () => number } = {}) {
  const calls: Call[] = [];
  const jobs = Array.from({ length: over.jobs ?? 1 }, (_, i) => ({ id: `j${i + 1}`, key: `c${i + 1}`, payload: {}, requested_by: 'u1', attempts: 1 }));
  const reply = (fn: string): unknown => {
    switch (fn) {
      case 'ai_budget_state': return over.budget ?? 'ok';
      case 'claim_background_jobs': return jobs;
      case 'organize_cook_context': return over.context ?? CTX;
      case 'ai_get_context': return over.aiCtx === undefined ? AI_CTX : over.aiCtx;
      case 'ai_guard_check': return over.guard ?? { verdict: 'ok', degraded: false };
      case 'complete_organize_cook': return over.complete ?? 'done';
      default: return null;
    }
  };
  const deps: JobsDeps = {
    rpc: (fn, args) => {
      calls.push({ fn, args });
      return Promise.resolve({ data: reply(fn), error: null });
    },
    claude: over.claude ?? (() => Promise.resolve({
      stopReason: 'end_turn', model: 'claude-sonnet-5-5', usage: USAGE,
      text: JSON.stringify({ dish: { dishId: 'lu-rou-fan', suggestedName: null }, changes: [{ op: 'less', ingredientId: 'sugar', replacesIngredientId: null, techniqueId: null, equipmentTypeId: null, label: '少糖' }], distance: 'tweak' }),
    })),
    now: over.clock ?? (() => Date.UTC(2026, 11, 2, 10, 0, 0)),
  };
  return { deps, calls, fns: () => calls.map((c) => c.fn) };
}

Deno.test('預算用完：不領任務', async () => {
  const s = setup({ budget: 'exhausted' });
  const r = await runOrganizeJobs(s.deps);
  assertEquals(r.paused, 'budget_exhausted');
  assertEquals(s.fns(), ['ai_budget_state']);
});

Deno.test('一筆紀錄：讀 → 檢查 → 呼叫 Claude → 程式再檢查 → 寫回 → 記用量', async () => {
  const s = setup();
  const r = await runOrganizeJobs(s.deps);
  assertEquals([r.claimed, r.done, r.failed], [1, 1, 0]);
  const done = s.calls.find((c) => c.fn === 'complete_organize_cook')!;
  assertEquals(done.args, {
    p_job: 'j1',
    p_result: {
      text_hash: 'h1', compared_to_cook_ids: ['c0'], ai_distance: 'tweak', model: 'claude-sonnet-5-5', dish_id: 'lu-rou-fan',
      changes: [{ op: 'less', ingredientId: 'sugar', label: '少糖' }],
    },
  });
  const usage = s.calls.find((c) => c.fn === 'ai_record_usage')!;
  assertEquals([usage.args.p_user, usage.args.p_task, usage.args.p_ok], ['u1', 'organize_cook', true]);
  assertEquals(s.calls.find((c) => c.fn === 'ai_record_outcome')!.args.p_outcome, 'passed');
  // 用量紀錄與任務結果都不帶使用者的文字
  assert(!JSON.stringify(usage.args).includes('滷肉飯'));
});

Deno.test('AI 憑空多出的改動被程式丟掉，結果記成 rewritten', async () => {
  const s = setup({
    claude: () => Promise.resolve({
      stopReason: 'end_turn', model: 'claude-sonnet-5-5', usage: USAGE,
      text: JSON.stringify({ dish: null, changes: [{ op: 'add', ingredientId: 'truffle', replacesIngredientId: null, techniqueId: null, equipmentTypeId: null, label: '加松露' }], distance: null }),
    }),
  });
  await runOrganizeJobs(s.deps);
  const p = s.calls.find((c) => c.fn === 'complete_organize_cook')!.args.p_result as { changes: unknown[]; dish_id: unknown; ai_distance: unknown };
  assertEquals([p.changes, p.dish_id, p.ai_distance], [[], null, null]);
  assertEquals(s.calls.find((c) => c.fn === 'ai_record_outcome')!.args.p_outcome, 'rewritten');
});

Deno.test('認不出來：通用菜名一起寫回', async () => {
  const s = setup({
    claude: () => Promise.resolve({
      stopReason: 'end_turn', model: 'claude-sonnet-5-5', usage: USAGE,
      text: JSON.stringify({ dish: { dishId: null, suggestedName: '清冰箱烘蛋' }, changes: [], distance: null }),
    }),
    context: { ...CTX, has_dish: false },
  });
  await runOrganizeJobs(s.deps);
  const p = s.calls.find((c) => c.fn === 'complete_organize_cook')!.args.p_result as { dish_id: unknown; suggested_name: unknown };
  assertEquals([p.dish_id, p.suggested_name], [null, '清冰箱烘蛋']);
});

Deno.test('紀錄已刪除或變回草稿：任務直接完成，不叫 AI', async () => {
  const s = setup({ context: { empty: true } });
  const r = await runOrganizeJobs(s.deps);
  assertEquals(r.skipped, 1);
  assertEquals(s.calls.find((c) => c.fn === 'complete_organize_cook')!.args, { p_job: 'j1', p_result: null });
  assert(!s.fns().includes('ai_guard_check'));
});

Deno.test('寫回時文字又改過：資料庫放回佇列，算 requeued', async () => {
  const s = setup({ complete: 'requeued' });
  assertEquals((await runOrganizeJobs(s.deps)).requeued, 1);
});

Deno.test('輸出不符格式：記 blocked、失敗退避重試', async () => {
  const s = setup({ claude: () => Promise.resolve({ stopReason: 'end_turn', model: 'm', usage: USAGE, text: '{"nope": 1}' }) });
  const r = await runOrganizeJobs(s.deps);
  assertEquals(r.failed, 1);
  assertEquals(s.calls.find((c) => c.fn === 'ai_record_outcome')!.args.p_outcome, 'blocked');
  assertEquals(s.calls.find((c) => c.fn === 'fail_background_job')!.args, { p_id: 'j1', p_code: 'invalid_output', p_retry: true });
});

Deno.test('Claude 出錯、拒答、截斷：失敗退避重試', async () => {
  const s1 = setup({ claude: () => Promise.reject(new UpstreamError('x')) });
  await runOrganizeJobs(s1.deps);
  assertEquals(s1.calls.find((c) => c.fn === 'fail_background_job')!.args.p_code, 'upstream_error');
  for (const [stop, code] of [['refusal', 'refused'], ['max_tokens', 'truncated']] as const) {
    const s = setup({ claude: () => Promise.resolve({ stopReason: stop, model: 'm', usage: USAGE, text: '' }) });
    await runOrganizeJobs(s.deps);
    assertEquals(s.calls.find((c) => c.fn === 'fail_background_job')!.args.p_code, code);
  }
});

Deno.test('帳號停用或 AI 被暫停：不整理、任務完成；總開關關閉：延後不算失敗', async () => {
  for (const aiCtx of [{ ...AI_CTX, status: 'suspended' }, { ...AI_CTX, ai_paused: true }]) {
    const s = setup({ aiCtx });
    const r = await runOrganizeJobs(s.deps);
    assertEquals(r.skipped, 1);
    assertEquals(s.calls.find((c) => c.fn === 'complete_organize_cook')!.args, { p_job: 'j1', p_result: null });
  }
  const off = setup({ aiCtx: { ...AI_CTX, ai_enabled: false } });
  const r = await runOrganizeJobs(off.deps);
  assertEquals([r.deferred, r.failed], [1, 0]);
  assert(off.fns().includes('release_background_jobs') && !off.fns().includes('fail_background_job'));
});

Deno.test('合理使用上限：延到明天；全站預算：延到下個月初；都不算失敗', async () => {
  const over = setup({ guard: { verdict: 'over_limit', degraded: false } });
  await runOrganizeJobs(over.deps);
  assertEquals(over.calls.find((c) => c.fn === 'release_background_jobs')!.args, { p_ids: ['j1'], p_delay_seconds: 14 * 3600 });
  const budget = setup({ guard: { verdict: 'budget_exhausted', degraded: true } });
  await runOrganizeJobs(budget.deps);
  assertEquals(budget.calls.find((c) => c.fn === 'release_background_jobs')!.args, { p_ids: ['j1'], p_delay_seconds: 29 * 86400 + 14 * 3600 });
});

Deno.test('預算用到提醒門檻：改用 Haiku', async () => {
  let model = '';
  const s = setup({ guard: { verdict: 'ok', degraded: true } });
  const inner = s.deps.claude;
  s.deps.claude = (req) => {
    model = req.model;
    return inner(req);
  };
  await runOrganizeJobs(s.deps);
  assertEquals(model, 'claude-haiku-5-5');
});

Deno.test('讀不到資料或資料庫出錯：只退避重試，不叫 AI', async () => {
  const s = setup({ context: { empty: false, user_id: 1 } });
  const r = await runOrganizeJobs(s.deps);
  assertEquals(r.failed, 1);
  assertEquals(s.calls.find((c) => c.fn === 'fail_background_job')!.args.p_code, 'invalid_input');
  assert(!s.fns().includes('ai_guard_check'));
});

Deno.test('一次最多處理一段時間：來不及的放回佇列', async () => {
  let t = Date.UTC(2026, 11, 2, 10, 0, 0);
  const s = setup({ jobs: 3, clock: () => t });
  const inner = s.deps.claude;
  s.deps.claude = (req) => {
    t += DEADLINE_MS + 1; // 第一個就用掉所有時間
    return inner(req);
  };
  const r = await runOrganizeJobs(s.deps);
  assertEquals([r.done, r.deferred], [1, 2]);
  assertEquals(s.calls.filter((c) => c.fn === 'release_background_jobs').map((c) => c.args.p_ids), [['j2'], ['j3']]);
});

Deno.test('secondsUntil：以 UTC 計算整點、日、月初，至少 60 秒', () => {
  const now = Date.UTC(2026, 11, 2, 10, 30, 0);
  assertEquals(secondsUntil('hour', now), 1800);
  assertEquals(secondsUntil('day', now), 13.5 * 3600);
  assertEquals(secondsUntil('month', Date.UTC(2026, 11, 31, 23, 59, 30)), 60);
  assertEquals(secondsUntil('month', Date.UTC(2026, 11, 2, 10, 0, 0)), 29 * 86400 + 14 * 3600);
});
