import { assertEquals, assertRejects } from 'jsr:@std/assert@1';
import { AI_TASKS, costUsd, degradeConfig, MODEL_PRICES, priceOf } from '../ai-models.ts';
import { hashInput, runAi, type ClaudeResponse, type Deps } from './pipeline.ts';
import { OK_CTX, TASKS } from './test-task.ts';
import { createProtection, type Rpc } from './usage.ts';

const USAGE = { inputTokens: 1000, outputTokens: 200, cacheReadTokens: 500, cacheWriteTokens: 100 };
const CONFIG = AI_TASKS.organize_cook;

Deno.test('費用：用價格表算，改價格不用改程式', () => {
  // haiku：1000×0.1 + 200×0.5 + 500×0.01 + 100×0.125 = 217.5 → /1e6
  assertEquals(costUsd('claude-haiku-5-5', USAGE), 0.0002175);
  assertEquals(costUsd('claude-sonnet-5-5', USAGE), (1000 * 2 + 200 * 10 + 500 * 0.1 + 100 * 2.5) / 1e6);
  assertEquals(costUsd('claude-haiku-5-5', { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }), 0);
  assertEquals(priceOf('claude-sonnet-5-5-20260101'), MODEL_PRICES['claude-sonnet-5-5']); // 帶日期尾巴
  assertEquals(priceOf('claude-sonnet-5-50'), MODEL_PRICES['claude-opus-5-5']); // 前綴不能亂配：認不得照最貴算
  assertEquals(priceOf('something-new'), MODEL_PRICES['claude-opus-5-5']);
});

Deno.test('降級：改用 Haiku（關思考），輸出上限不變', () => {
  const low = degradeConfig(CONFIG);
  assertEquals([low.model, low.thinking, low.maxOutputTokens], ['claude-haiku-5-5', 'off', 1000]);
});

function fakeRpc(guard: unknown, calls: { fn: string; args: Record<string, unknown> }[] = []): Rpc {
  return (fn, args) => {
    calls.push({ fn, args });
    return Promise.resolve({ data: fn === 'ai_guard_check' ? guard : null, error: null });
  };
}
const CALL = { userId: 'u1', ctx: OK_CTX, task: 'organize_cook' as const, config: CONFIG };

Deno.test('guard：資料庫的判斷轉成錯誤代號；背景任務不算速率', async () => {
  for (const verdict of ['budget_exhausted', 'over_limit', 'rate_limited'] as const) {
    const g = createProtection(fakeRpc({ verdict, degraded: false })).guard!;
    assertEquals(await g(CALL), verdict);
  }
  const calls: { fn: string; args: Record<string, unknown> }[] = [];
  const g = createProtection(fakeRpc({ verdict: 'ok', degraded: false }, calls)).guard!;
  assertEquals(await g(CALL), null);
  assertEquals(calls.map((c) => c.args.p_background), [true]);
});

Deno.test('guard：預算 80% 時套用降級', async () => {
  const g = createProtection(fakeRpc({ verdict: 'ok', degraded: true })).guard!;
  const next = await g(CALL);
  assertEquals(typeof next === 'object' && next !== null && next.config.model, 'claude-haiku-5-5');
});

Deno.test('guard：時節卡在預算 80% 時不降級', async () => {
  const g = createProtection(fakeRpc({ verdict: 'ok', degraded: true })).guard!;
  const config = AI_TASKS.seasonal_card;
  assertEquals(await g({ userId: null, ctx: OK_CTX, task: 'seasonal_card', config }), { config });
});

Deno.test('guard：資料庫出錯就不放行', async () => {
  const g = createProtection(() => Promise.resolve({ data: null, error: { code: 'XX000' } })).guard!;
  await assertRejects(() => g(CALL));
  const g2 = createProtection(fakeRpc({ verdict: 'weird', degraded: false })).guard!;
  await assertRejects(() => g2(CALL));
});

Deno.test('onUsage：寫入費用與雜湊，不含輸入內容；寫失敗不丟錯', async () => {
  const calls: { fn: string; args: Record<string, unknown> }[] = [];
  const p = createProtection(fakeRpc(null, calls));
  const record = { userId: 'u1', task: 'organize_cook' as const, model: 'claude-haiku-5-5', usage: USAGE, ok: true, latencyMs: 12, inputHash: 'a'.repeat(32), inputRatio: 50 };
  await p.onUsage!(record);
  assertEquals(calls[0].fn, 'ai_record_usage');
  assertEquals(calls[0].args.p_cost_usd, 0.0002175);
  assertEquals(calls[0].args.p_input_hash, 'a'.repeat(32));
  assertEquals(JSON.stringify(calls[0].args).includes('text'), false);
  const bad = createProtection(() => Promise.reject(new Error('boom')));
  await bad.onUsage!(record);
});

Deno.test('整合：被 guard 擋下不呼叫 Claude；放行時帶著雜湊與長度比例寫用量', async () => {
  let claudeCalls = 0;
  const recorded: Record<string, unknown>[] = [];
  const base: Deps = {
    getContext: () => Promise.resolve(OK_CTX),
    claude: () => {
      claudeCalls++;
      return Promise.resolve({ stopReason: 'end_turn', text: '{"reply":"hi","length":2}', usage: USAGE, model: 'claude-haiku-5-5' } as ClaudeResponse);
    },
    tasks: TASKS,
  };
  const blocked = { ...base, guard: () => Promise.resolve('rate_limited' as const) };
  assertEquals(await runAi(blocked, 'u1', 'organize_cook', { text: 'hi' }), { ok: false, error: 'rate_limited' });
  assertEquals(claudeCalls, 0);
  const ok: Deps = { ...base, onUsage: (r) => (recorded.push(r), Promise.resolve()) };
  await runAi(ok, 'u1', 'organize_cook', { text: '字'.repeat(100) });
  assertEquals(recorded[0].inputRatio, 50); // 100 / 200
  assertEquals(recorded[0].inputHash, await hashInput({ text: '字'.repeat(100) }));
  assertEquals(/^[0-9a-f]{32}$/.test(recorded[0].inputHash as string), true);
});
