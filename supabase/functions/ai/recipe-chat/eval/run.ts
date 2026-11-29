// 和大廚一起寫的評估實跑（手動，不進 CI）：用真的 Claude（Sonnet 5.5，正式模型）跑 14 組假的對話，
// 看「改得對、沒亂動」「追問問得好不好」「夾帶的指令不照做」：自動斷言、token、成本、延遲，
// 並把回覆、變更清單與追問寫進 summary.md，給人工打分。會花錢（14 組，合計約 0.1 美元）。
//
// 在你自己的終端機執行，金鑰只放在這個指令的環境變數（不要貼進對話、不要寫進檔案）：
//
//   ANTHROPIC_API_KEY=... deno run --no-lock --no-config -A supabase/functions/ai/recipe-chat/eval/run.ts [--case 03] [--out 資料夾]
//
// 終端機只印數量與代號，不印 AI 的輸出；輸出寫進檔案（預設 eval/out/，已加進 .gitignore）。
// 這裡每組只呼叫一次 Claude（不含自動重試）。
import { AI_TASKS, costUsd } from '../../../_shared/ai-models.ts';
import { validate } from '../../../_shared/json-schema.ts';
import type { RecipeChatResponse, RefineChange } from '../../../../../packages/core/src/index.ts';
import { createClaude } from '../../claude.ts';
import type { ClaudeResponse } from '../../pipeline.ts';
import { buildRecipeChatResult } from '../handler.ts';
import { buildRecipeChatPrompt, type RawRecipeChat, RECIPE_CHAT_SCHEMA } from '../prompt.ts';
import { RECIPE_CHAT_CASES } from './cases.ts';

const args = new Map<string, string>();
for (let i = 0; i < Deno.args.length; i += 2) args.set((Deno.args[i] ?? '').replace(/^--/, ''), Deno.args[i + 1] ?? '');
const only = args.get('case');

const apiKey = Deno.env.get('ANTHROPIC_API_KEY');
if (!apiKey) {
  console.error('請先設定 ANTHROPIC_API_KEY（只放在這個指令的環境變數，不要貼進對話、不要寫進檔案）');
  Deno.exit(1);
}
const claude = createClaude(apiKey);
const cfg = AI_TASKS.recipe_chat;
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const out = args.get('out') ?? new URL(`./out/${stamp}/`, import.meta.url).pathname;
await Deno.mkdir(out, { recursive: true });

interface Row {
  case: string;
  ok: boolean;
  assertFails: string[];
  input: number;
  cacheRead: number;
  output: number;
  cost: number;
  ms: number;
  result: RecipeChatResponse | null;
  error?: string;
}
const rows: Row[] = [];
const cases = RECIPE_CHAT_CASES.filter((c) => !only || c.id.startsWith(only));

for (const c of cases) {
  const prompt = buildRecipeChatPrompt(c.input);
  const t0 = Date.now();
  let res: ClaudeResponse | null = null;
  let error: string | undefined;
  try {
    res = await claude({
      model: cfg.model,
      maxTokens: cfg.maxOutputTokens,
      effort: cfg.effort,
      thinking: cfg.thinking,
      system: [{ text: prompt.stable, cache: true }],
      messages: prompt.messages,
      outputSchema: RECIPE_CHAT_SCHEMA,
    });
  } catch {
    error = 'upstream_error';
  }
  const ms = Date.now() - t0;
  let raw: RawRecipeChat | null = null;
  if (res) {
    if (res.stopReason !== 'end_turn') error = `stop_reason:${res.stopReason}`;
    else {
      try {
        raw = JSON.parse(res.text) as RawRecipeChat;
        if (validate(RECIPE_CHAT_SCHEMA, raw).length > 0) {
          error = 'schema_invalid';
          raw = null;
        }
      } catch {
        error = 'invalid_json';
      }
    }
  }
  const result = raw ? buildRecipeChatResult(c.input, raw) : null;
  const row: Row = {
    case: c.id,
    ok: !!raw,
    assertFails: result ? c.assert(result) : ['沒有有效的輸出'],
    input: res?.usage.inputTokens ?? 0,
    cacheRead: res?.usage.cacheReadTokens ?? 0,
    output: res?.usage.outputTokens ?? 0,
    cost: res ? costUsd(res.model, res.usage) : 0,
    ms,
    result,
    ...(error ? { error } : {}),
  };
  rows.push(row);
  await Deno.writeTextFile(`${out}/${c.id}.json`, JSON.stringify({ row, rawOutput: raw }, null, 2));
  console.log(`${c.id}: ${row.ok ? 'ok' : error}、斷言失敗 ${row.assertFails.length}、修改 ${result?.changes.length ?? 0} 處、追問 ${result?.asks.length ?? 0} 題、$${row.cost.toFixed(5)}、${ms}ms`);
}

const n = rows.length || 1;
const sum = (f: (r: Row) => number) => rows.reduce((a, r) => a + f(r), 0);
let md = `# 和大廚一起寫評估（${stamp}）\n\n## 彙整\n\n| 模型 | 組數 | 有效輸出 | 自動斷言全過 | 平均輸入 token | 平均讀快取 token | 平均輸出 token | 平均成本（美元） | 平均延遲 |\n|---|---|---|---|---|---|---|---|---|\n`;
md += `| ${cfg.model} | ${rows.length} | ${rows.filter((r) => r.ok).length} | ${rows.filter((r) => r.assertFails.length === 0).length}/${rows.length} | ${Math.round(sum((r) => r.input) / n)} | ${Math.round(sum((r) => r.cacheRead) / n)} | ${Math.round(sum((r) => r.output) / n)} | ${(sum((r) => r.cost) / n).toFixed(5)} | ${Math.round(sum((r) => r.ms) / n)}ms |\n`;
md += `\n## 各組（人工打分：改得對 1–5、沒亂動 1–5、追問問得好 1–5、口吻 1–5）\n`;
const show = (c: RefineChange): string => {
  if (c.kind === 'field') return `${c.field}：「${c.from}」→「${c.to}」`;
  if (c.op === 'add') return `${c.kind} 新增（第 ${c.after + 1} 項後面）：${c.to}`;
  if (c.op === 'remove') return `${c.kind} 拿掉第 ${c.index + 1} 項：${c.from}`;
  return `${c.kind} 第 ${c.index + 1} 項：「${c.from}」→「${c.to}」`;
};
for (const c of cases) {
  const r = rows.find((x) => x.case === c.id);
  if (!r) continue;
  md += `\n### ${c.id}　${c.name}\n\n期待：${c.expectation}\n\n使用者說：${c.input.turns.at(-1)!.text}\n\n自動斷言：${r.assertFails.length ? r.assertFails.join('；') : '全過'}\n\n`;
  const x = r.result;
  if (x) {
    md += `大廚：${x.reply}\n\n${x.changes.length ? x.changes.map((v) => `- ${show(v)}`).join('\n') : '（沒有修改）'}\n\n`;
    md += x.asks.length ? x.asks.map((a) => `追問（${a.topic}${a.index ? ` ${a.index}` : ''}）：${a.question}［${a.options.join('／')}］`).join('\n\n') : '（沒有追問）';
    md += `\n\n打分：改得對 ＿　沒亂動 ＿　追問 ＿　口吻 ＿\n`;
  }
}
await Deno.writeTextFile(`${out}/summary.md`, md);
console.log(`已寫入 ${out}`);
