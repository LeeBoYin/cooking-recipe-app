// 跑 organize_cook 的評估：把評估集的每一組案例送給真的 Claude，用和正式環境同一份提示詞、輸出格式與程式再檢查，
// 再和人工標的正確答案比，印出一份只含數字與字典 ID 的報告。
//
//   ANTHROPIC_API_KEY=... deno run --no-lock --no-config --allow-read=evals,packages,supabase \
//     --allow-env --allow-net=api.anthropic.com evals/organize-cook/run.ts [評估集檔案] [--model sonnet|haiku|opus]
//
// 金鑰只從環境變數讀，不寫進任何檔案、不印出來。沒給檔案時用 cases.example.json（只有幾組示範，不能拿來評分）。
// 每組案例呼叫一次 Claude（花費照 03〈模型選擇〉的價格算，30 組約 US$0.2 以內）。
import { AI_TASKS, costUsd, degradeConfig, type TaskConfig } from '../../supabase/functions/_shared/ai-models.ts';
import { createClaude } from '../../supabase/functions/_shared/ai/claude.ts';
import { type Deps, runAi } from '../../supabase/functions/_shared/ai/pipeline.ts';
import { checkOrganizeOutput, organizeCookTask } from '../../supabase/functions/background-jobs/organize.ts';
import { buildContext, type CaseFile, validateCaseFile } from './cases.ts';
import { type CaseFailure, type CaseScore, scoreCase, summarize } from './score.ts';

const args = Deno.args.filter((a) => !a.startsWith('--'));
const modelFlag = Deno.args.find((a, i) => Deno.args[i - 1] === '--model');
const file = args.find((a) => a !== modelFlag) ?? 'evals/organize-cook/cases.example.json';

const apiKey = Deno.env.get('ANTHROPIC_API_KEY')?.trim();
if (!apiKey) {
  console.error('請先設定環境變數 ANTHROPIC_API_KEY（只在這一次指令裡帶，不要寫進檔案）。');
  Deno.exit(1);
}

const raw: unknown = JSON.parse(await Deno.readTextFile(file));
const problems = validateCaseFile(raw);
if (problems.length > 0) {
  console.error(`評估集格式不對（${problems.length} 個問題）：\n${problems.map((p) => `- ${p}`).join('\n')}`);
  Deno.exit(1);
}
const cases = (raw as CaseFile).cases;

const base: TaskConfig = AI_TASKS.organize_cook;
const config: TaskConfig =
  modelFlag === 'haiku' ? degradeConfig(base) : modelFlag === 'opus' ? { ...base, model: 'claude-opus-5-5' } : base;
if (modelFlag && !['sonnet', 'haiku', 'opus'].includes(modelFlag)) {
  console.error('--model 只能是 sonnet、haiku 或 opus');
  Deno.exit(1);
}

const claude = createClaude(apiKey);
const usage = { input: 0, output: 0, cost: 0 };
const deps: Deps = {
  getContext: () => Promise.resolve({ status: 'active', ai_paused: false, plan: 'free', ai_enabled: true }),
  claude,
  tasks: { organize_cook: organizeCookTask as never },
  guard: () => Promise.resolve({ config }),
  onUsage: (r) => {
    usage.input += r.usage.inputTokens + r.usage.cacheReadTokens + r.usage.cacheWriteTokens;
    usage.output += r.usage.outputTokens;
    usage.cost += costUsd(r.model, r.usage);
    return Promise.resolve();
  },
};

const results: (CaseScore | CaseFailure)[] = [];
for (const c of cases) {
  const ctx = buildContext(c);
  const res = await runAi(deps, ctx.user_id, 'organize_cook', ctx);
  if (!res.ok) {
    results.push({ id: c.id, kind: c.kind, failed: true, error: res.error });
    console.log(`  ✗ ${c.id}  ${res.error}`);
    continue;
  }
  const out = res.output as { changes: { op: string }[] };
  const checked = checkOrganizeOutput(ctx, res.output);
  const score = scoreCase(c, out, checked);
  results.push(score);
  const flags = [
    score.dish.evaluated && !score.dish.correct ? '一道菜錯' : '',
    score.changes.fabricatedKeys.length > 0 ? `多出：${score.changes.fabricatedKeys.join('、')}` : '',
    score.changes.missedKeys.length > 0 ? `漏掉：${score.changes.missedKeys.join('、')}` : '',
    score.distance.evaluated && !score.distance.correct ? 'distance 不同' : '',
  ].filter(Boolean);
  console.log(`  ${flags.length === 0 ? '✓' : '△'} ${c.id}${flags.length ? '  ' + flags.join('；') : ''}`);
}

const pct = (v: number | null) => (v === null ? '—' : `${(v * 100).toFixed(1)}%`);
const s = summarize(results);
console.log(`\n模型：${config.model}（effort ${config.effort}）　案例：${s.cases}（失敗 ${s.failedCases}）`);
console.log(`一道菜認對：${pct(s.dish.accuracy)}（${s.dish.evaluated} 組）；字典沒有時正確回 null：${pct(s.dish.nullAccuracy)}（${s.dish.nullEvaluated} 組）`);
console.log(`改動的準確率：${pct(s.changes.precision)}　找全的比例：${pct(s.changes.recall)}`);
console.log(`憑空多出改動的比例：${pct(s.changes.fabricatedRate)}（程式檢查前 ${pct(s.changes.rawFabricatedRate)}；有多出改動的案例 ${s.changes.casesWithFabricated} 組）`);
console.log(`distance 相同的比例：${pct(s.distance.accuracy)}（${s.distance.evaluated} 組）；平均差幾級：${s.distance.meanGap === null ? '—' : s.distance.meanGap.toFixed(2)}`);
for (const [kind, k] of Object.entries(s.byKind)) console.log(`  ${kind}（${k.cases} 組）：找全 ${pct(k.recall)}、多出 ${pct(k.fabricatedRate)}`);
console.log(`用量：輸入 ${usage.input} token、輸出 ${usage.output} token，約 US$${usage.cost.toFixed(4)}`);
if (s.cases < 30) console.log('\n注意：案例少於 30 組，這份數字只用來確認流程，不能當成評分。');
