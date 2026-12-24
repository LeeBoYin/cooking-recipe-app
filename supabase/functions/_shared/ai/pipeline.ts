// AI 任務的主流程（純邏輯：Claude、資料庫、任務都由外面傳進來，方便用假的回應測試）。
// 依序：帳號啟用中 → AI 總開關 → 任務在白名單 → 輸入格式與長度 → 【用量保護的掛載點】→ 組 prompt
//      → 呼叫 Claude → 檢查 stop_reason → 用 JSON Schema 驗證輸出 → 回傳輸出與 token 用量。
// 紀錄與錯誤都不含使用者輸入與 AI 的回應。
import { AI_TASKS, isTaskName, type TaskConfig, type TaskName } from '../ai-models.ts';
import { type JsonSchema, validate } from './json-schema.ts';

// 背景工作依代號決定重試、延後或放棄（見 03〈AI 不能用時〉）
export type AiErrorCode =
  | 'account_inactive' // 帳號停用
  | 'ai_paused' //        管理員暫停了這個人的 AI
  | 'ai_disabled' //      AI 總開關關閉
  | 'unknown_task' //     不在白名單，或沒有任務定義
  | 'invalid_input' //    格式或長度不符
  | 'rate_limited' //     速率限制
  | 'over_limit' //       合理使用上限
  | 'budget_exhausted' // 每月預算用完
  | 'refused' //          Claude 拒答（stop_reason: refusal）
  | 'truncated' //        輸出被截斷（max_tokens）
  | 'invalid_output' //   輸出不是合法 JSON 或不符合 schema
  | 'upstream_error'; //  Claude 服務出錯或逾時

export interface AiContext {
  status: 'active' | 'suspended';
  ai_paused: boolean;
  plan: 'free' | 'plus';
  ai_enabled: boolean;
}

// 組好的 prompt：stable 放角色、規則與輸出格式（每次相同，會被快取）；
// volatile 放這次才有的內容；messages 是這次要處理的資料。
export interface PromptParts {
  stable: string;
  volatile?: string;
  messages: { role: 'user' | 'assistant'; content: string }[];
}

export interface TaskDefinition<I = unknown> {
  parseInput(raw: unknown): { ok: true; value: I } | { ok: false };
  buildPrompt(input: I, ctx: AiContext): PromptParts;
  outputSchema: JsonSchema;
  // 自由文字的長度與上限（字數），給異常偵測看「輸入長度是不是一直貼著上限」；沒有自由文字的任務不用填
  inputSize?(input: I): { length: number; limit: number };
}

export interface ClaudeRequest {
  model: string;
  maxTokens: number;
  effort: TaskConfig['effort'];
  thinking: TaskConfig['thinking'];
  system: { text: string; cache: boolean }[];
  messages: PromptParts['messages'];
  outputSchema: JsonSchema;
}

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

export interface ClaudeResponse {
  stopReason: string | null;
  text: string; // 第一個文字區塊；沒有就是空字串
  usage: Usage;
  model: string;
}

export class UpstreamError extends Error {}

export interface Deps {
  getContext(userId: string | null): Promise<AiContext | null>;
  claude(req: ClaudeRequest): Promise<ClaudeResponse>;
  tasks: Partial<Record<TaskName, TaskDefinition<never>>>;
  // 【掛載點】速率限制、合理使用上限、每月預算降級／停用都在這裡檢查：
  // 回傳錯誤代號就擋下（rate_limited／over_limit／budget_exhausted），回傳 null 放行。
  // 也可以改寫這次用的設定（例如預算快用完時把改用 Haiku）。
  guard?(call: { userId: string | null; task: TaskName; ctx: AiContext; config: TaskConfig }): Promise<AiErrorCode | { config: TaskConfig } | null>;
  // 每次呼叫 Claude 之後（成功或失敗）把用量交出去寫紀錄；inputHash 與 inputRatio 給異常偵測，不含輸入內容
  onUsage?(record: {
    userId: string | null;
    task: TaskName;
    model: string;
    usage: Usage;
    extraUsd?: number; // token 以外的費用（網路搜尋）
    ok: boolean;
    latencyMs: number;
    inputHash: string;
    inputRatio: number | null;
  }): Promise<void>;
}

export type AiResult =
  | { ok: true; output: unknown; usage: Usage; model: string }
  | { ok: false; error: AiErrorCode };

// 輸入的 SHA-256 前 32 碼（十六進位），只用來比對「是不是同樣的輸入」；不存內容
export async function hashInput(raw: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(raw) ?? '');
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].slice(0, 16).map((b) => b.toString(16).padStart(2, '0')).join('');
}

const fail = (error: AiErrorCode): AiResult => ({ ok: false, error });

// userId 是 null：不是為哪一個人做的任務（時節卡），只看全站預算、只算全站花費
export async function runAi(deps: Deps, userId: string | null, rawTask: unknown, rawInput: unknown): Promise<AiResult> {
  // 1. 帳號
  const ctx = await deps.getContext(userId);
  if (!ctx || ctx.status !== 'active') return fail('account_inactive');
  if (ctx.ai_paused) return fail('ai_paused');
  if (!ctx.ai_enabled) return fail('ai_disabled');

  // 2. 任務白名單
  if (!isTaskName(rawTask)) return fail('unknown_task');
  const task: TaskName = rawTask;
  let config: TaskConfig = AI_TASKS[task];
  const def = deps.tasks[task] as TaskDefinition | undefined;
  if (!def) return fail('unknown_task');

  // 3. 輸入格式與長度
  const parsed = def.parseInput(rawInput);
  if (!parsed.ok) return fail('invalid_input');

  // 4. 用量保護
  if (deps.guard) {
    const verdict = await deps.guard({ userId, task, ctx, config });
    if (typeof verdict === 'string') return fail(verdict);
    if (verdict) config = verdict.config;
  }

  // 5. 組 prompt、呼叫 Claude
  const prompt = def.buildPrompt(parsed.value, ctx);
  const system = [{ text: prompt.stable, cache: true }, ...(prompt.volatile ? [{ text: prompt.volatile, cache: false }] : [])];
  const inputHash = await hashInput(rawInput);
  const size = def.inputSize?.(parsed.value as never);
  const inputRatio = size && size.limit > 0 ? Math.min(100, Math.round((size.length / size.limit) * 100)) : null;
  const startedAt = Date.now();
  let response: ClaudeResponse;
  try {
    response = await deps.claude({
      model: config.model,
      maxTokens: config.maxOutputTokens,
      effort: config.effort,
      thinking: config.thinking,
      system,
      messages: prompt.messages,
      outputSchema: def.outputSchema,
    });
  } catch (e) {
    if (e instanceof UpstreamError) return fail('upstream_error');
    throw e;
  }
  await deps.onUsage?.({
    userId,
    task,
    model: response.model,
    usage: response.usage,
    ok: response.stopReason === 'end_turn',
    latencyMs: Date.now() - startedAt,
    inputHash,
    inputRatio,
  });

  // 6. stop_reason：拒答與截斷都不用半截的輸出
  if (response.stopReason === 'refusal') return fail('refused');
  if (response.stopReason === 'max_tokens') return fail('truncated');
  if (response.stopReason !== 'end_turn' && response.stopReason !== 'stop_sequence') return fail('invalid_output');

  // 7. 輸出要是合法 JSON，而且符合 schema
  let output: unknown;
  try {
    output = JSON.parse(response.text);
  } catch {
    return fail('invalid_output');
  }
  if (validate(def.outputSchema, output).length > 0) return fail('invalid_output');

  return { ok: true, output, usage: response.usage, model: response.model };
}
