// 測試用的任務定義：主流程（pipeline）的測試用的假任務，借用 organize_cook 的名字；真正的 organize_cook 在 background-jobs/organize.ts。
import type { AiContext, Deps, TaskDefinition } from './pipeline.ts';

export const OK_CTX: AiContext = { status: 'active', ai_paused: false, plan: 'free', ai_enabled: true };
export const USAGE = { inputTokens: 100, outputTokens: 20, cacheReadTokens: 50, cacheWriteTokens: 0 };

const LIMIT = 200;

const echo: TaskDefinition<{ text: string }> = {
  parseInput(raw) {
    const text = (raw as { text?: unknown } | null)?.text;
    return typeof text === 'string' && text.length > 0 && [...text].length <= LIMIT ? { ok: true, value: { text } } : { ok: false };
  },
  buildPrompt: (input) => ({ stable: '照格式回覆。', messages: [{ role: 'user', content: input.text }] }),
  outputSchema: {
    type: 'object',
    properties: { reply: { type: 'string' }, length: { type: 'integer' } },
    required: ['reply', 'length'],
    additionalProperties: false,
  },
  inputSize: (input) => ({ length: [...input.text].length, limit: LIMIT }),
};

export const TASKS: Deps['tasks'] = { organize_cook: echo as TaskDefinition<never> };
