// background-jobs 的處理流程（和 Deno.serve、Supabase 用戶端分開，才能用假的 Claude 與假的資料庫單獨測試）。
// 16 第六節：全站預算用完就不領 → 領 10 個 → organize_cook_context → 用量保護 → 組 prompt → 呼叫 Claude
// → 程式再檢查 → complete_organize_cook → ai_record_usage。
// 紀錄只有數量與錯誤代號，不含任何使用者的文字。
import { type AiErrorCode, type ClaudeRequest, type ClaudeResponse, type Deps, runAi } from '../_shared/ai/pipeline.ts';
import { createProtection, recordOutcome, type Rpc } from '../_shared/ai/usage.ts';
import { checkOrganizeOutput, organizeCookTask, parseOrganizeContext } from './organize.ts';

export const BATCH_SIZE = 10;
// 一次呼叫最多處理這麼久；超過的任務放回佇列，下一分鐘的排程再領（Edge Function 有執行時間上限）
export const DEADLINE_MS = 100_000;

export interface JobsDeps {
  rpc: Rpc;
  claude: (req: ClaudeRequest) => Promise<ClaudeResponse>;
  now(): number;
  // 這次呼叫是什麼時候開始的（前面先跑了別的任務時傳進來）；沒傳就從這裡算
  startedAt?: number;
}

export interface JobsSummary {
  paused?: 'budget_exhausted';
  claimed: number;
  done: number;
  skipped: number;
  requeued: number;
  deferred: number;
  failed: number;
}

interface ClaimedJob {
  id: string;
  requested_by: string | null;
}

class RpcError extends Error {
  constructor(readonly fn: string, readonly code: string) {
    super(`${fn}:${code}`);
  }
}

async function call<T>(rpc: Rpc, fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await rpc(fn, args);
  if (error) throw new RpcError(fn, error.code ?? 'unknown');
  return data as T;
}

// 離下一個 UTC 的整點、日、月初還有幾秒（預算與合理使用上限的「天」「月」都用 UTC 切）
export function secondsUntil(unit: 'hour' | 'day' | 'month', nowMs: number): number {
  const d = new Date(nowMs);
  const next =
    unit === 'hour'
      ? Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours() + 1)
      : unit === 'day'
        ? Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1)
        : Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
  return Math.max(60, Math.ceil((next - nowMs) / 1000));
}

type Outcome = 'done' | 'skipped' | 'requeued' | 'deferred' | 'failed';

export async function runOrganizeJobs(deps: JobsDeps): Promise<JobsSummary> {
  const summary: JobsSummary = { claimed: 0, done: 0, skipped: 0, requeued: 0, deferred: 0, failed: 0 };
  const startedAt = deps.startedAt ?? deps.now();

  // 全站預算用完就不領（任務留在佇列，下個月初之後才會再跑）
  const budget = await call<string>(deps.rpc, 'ai_budget_state', {});
  if (budget === 'exhausted') return { ...summary, paused: 'budget_exhausted' };

  const jobs = await call<ClaimedJob[]>(deps.rpc, 'claim_background_jobs', { p_kind: 'organize_cook', p_limit: BATCH_SIZE });
  summary.claimed = jobs.length;

  const ai: Deps = {
    getContext: async (userId) => {
      const data = await call<Record<string, unknown> | null>(deps.rpc, 'ai_get_context', { p_user: userId });
      return data ? (data as unknown as Awaited<ReturnType<Deps['getContext']>>) : null;
    },
    claude: deps.claude,
    tasks: { organize_cook: organizeCookTask as never },
    ...createProtection(deps.rpc),
  };

  const release = (id: string, delaySeconds: number) =>
    call(deps.rpc, 'release_background_jobs', { p_ids: [id], p_delay_seconds: delaySeconds });
  const fail = (id: string, code: string) => call(deps.rpc, 'fail_background_job', { p_id: id, p_code: code, p_retry: true });

  async function processOne(job: ClaimedJob): Promise<Outcome> {
    const raw = await call<unknown>(deps.rpc, 'organize_cook_context', { p_job: job.id });
    if (typeof raw === 'object' && raw !== null && (raw as { empty?: unknown }).empty === true) {
      await call(deps.rpc, 'complete_organize_cook', { p_job: job.id, p_result: null });
      return 'skipped';
    }
    const parsed = parseOrganizeContext(raw);
    if (!parsed.ok) {
      await fail(job.id, 'invalid_input');
      return 'failed';
    }
    const ctx = parsed.value;

    const result = await runAi(ai, ctx.user_id, 'organize_cook', raw);
    if (!result.ok) return await onAiError(job.id, result.error, ctx.user_id);

    const checked = checkOrganizeOutput(ctx, result.output);
    const status = await call<string>(deps.rpc, 'complete_organize_cook', {
      p_job: job.id,
      p_result: {
        text_hash: ctx.text_hash,
        compared_to_cook_ids: ctx.compare_ids,
        changes: checked.changes,
        ai_distance: checked.distance,
        model: result.model,
        dish_id: checked.dishId,
        ...(checked.suggestedName ? { suggested_name: checked.suggestedName } : {}),
      },
    });
    // 檢查結果的代號：全部通過、部分項目被丟掉（記成 rewritten）、整份沒過（下面的 invalid_output，記成 blocked）
    await recordOutcome(deps.rpc, ctx.user_id, 'organize_cook', checked.dropped > 0 ? 'rewritten' : 'passed');
    return status === 'requeued' ? 'requeued' : status === 'skipped' ? 'skipped' : 'done';
  }

  async function onAiError(id: string, code: AiErrorCode, userId: string): Promise<Outcome> {
    switch (code) {
      case 'account_inactive':
      case 'ai_paused':
        // 帳號停用或 AI 被暫停：紀錄照常發佈，只是不整理
        await call(deps.rpc, 'complete_organize_cook', { p_job: id, p_result: null });
        return 'skipped';
      case 'ai_disabled':
      case 'rate_limited':
        await release(id, secondsUntil('hour', deps.now()));
        return 'deferred';
      case 'over_limit':
        await release(id, secondsUntil('day', deps.now()));
        return 'deferred';
      case 'budget_exhausted':
        await release(id, secondsUntil('month', deps.now()));
        return 'deferred';
      case 'invalid_output':
        await recordOutcome(deps.rpc, userId, 'organize_cook', 'blocked');
        await fail(id, code);
        return 'failed';
      default:
        // refused、truncated、upstream_error、unknown_task、invalid_input：照退避重試，次數用完就放棄
        await fail(id, code);
        return 'failed';
    }
  }

  for (let i = 0; i < jobs.length; i++) {
    const job = jobs[i];
    if (deps.now() - startedAt > DEADLINE_MS) {
      // 來不及了：剩下的放回佇列，不算一次嘗試
      for (const rest of jobs.slice(i)) {
        await release(rest.id, 0);
        summary.deferred++;
      }
      break;
    }
    try {
      summary[await processOne(job)]++;
    } catch (e) {
      // 只留代號：哪個函式、什麼錯誤碼；不含任何使用者的內容
      const code = e instanceof RpcError ? `${e.fn}:${e.code}` : 'exception';
      console.error('background-jobs: organize_cook failed', code);
      try {
        await fail(job.id, e instanceof RpcError ? e.fn : 'exception');
      } catch {
        console.error('background-jobs: fail_background_job failed');
      }
      summary.failed++;
    }
  }
  return summary;
}
