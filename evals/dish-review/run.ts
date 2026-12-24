// 跑每月檢討字典（dish_review）的考題：和正式環境同一份提示詞、輸出格式、分組與程式檢查，真的叫 Claude。
//
//   ANTHROPIC_API_KEY=... pnpm eval:dish-review
//
// 金鑰只從環境變數讀，不寫進任何檔案、不印出來。沒達到門檻時結束代碼是 1。
import { AI_TASKS, costUsd } from '../../supabase/functions/_shared/ai-models.ts';
import { createClaude } from '../../supabase/functions/_shared/ai/claude.ts';
import { type Deps, runAi } from '../../supabase/functions/_shared/ai/pipeline.ts';
import { checkReview, dishReviewTask, pickBatch, type Suggestion } from '../../supabase/functions/background-jobs/dish-review.ts';
import { buildDictionary, buildNames, type DishReviewCase, PASS, score, validateCases } from './score.ts';

const apiKey = Deno.env.get('ANTHROPIC_API_KEY')?.trim();
if (!apiKey) {
  console.error('請先設定環境變數 ANTHROPIC_API_KEY（只在這一次指令裡帶，不要寫進檔案）。');
  Deno.exit(1);
}
const cases: DishReviewCase[] = JSON.parse(await Deno.readTextFile('evals/dish-review/cases.json')).cases;
const problems = validateCases(cases);
if (problems.length > 0) {
  console.error(`考題不能用：\n${problems.map((p) => `- ${p}`).join('\n')}`);
  Deno.exit(1);
}

const config = AI_TASKS.dish_review;
let cost = 0;
const deps: Deps = {
  getContext: () => Promise.resolve({ status: 'active', ai_paused: false, plan: 'free', ai_enabled: true }),
  claude: createClaude(apiKey),
  tasks: { dish_review: dishReviewTask as never },
  guard: () => Promise.resolve({ config }),
  onUsage: (r) => {
    cost += costUsd(r.model, r.usage);
    return Promise.resolve();
  },
};

const dictionary = buildDictionary(cases);
const answers: Suggestion[] = [];
let left = buildNames(cases);
while (left.length > 0) {
  const batch = pickBatch(left);
  left = left.filter((n) => !batch.includes(n));
  const result = await runAi(deps, null, 'dish_review', batch);
  const checked = result.ok ? checkReview(batch, dictionary, result.output) : null;
  console.log(`一批 ${batch.length} 個：${checked ? '完成' : `失敗（${result.ok ? '編號對不上' : result.error}）`}`);
  if (checked) answers.push(...checked);
}

const report = score(cases, answers);
const nameOf = new Map(cases.map((c) => [c.id, c.name]));
const got = new Map(answers.map((a) => [a.key, a]));
for (const w of report.wrongKind) console.log(`  分類不同 ${w.id}「${nameOf.get(w.id)}」：應該 ${w.expected}，得到 ${w.got ?? '沒有答案'}`);
for (const id of report.wrongDish) console.log(`  指錯菜 ${id}「${nameOf.get(id)}」：得到 ${got.get(id)?.dish_id ?? '不在候選裡的 ID'}`);
console.log(`\n模型：${config.model}（effort ${config.effort}）`);
console.log(`分類對：${report.kindCorrect}／${report.total}（${(report.kindAccuracy * 100).toFixed(1)}%，要 ${PASS.minKindAccuracy * 100}% 以上）`);
console.log(`指錯菜：${report.wrongDish.length} 題（最多 ${PASS.maxWrongDish} 題）`);
console.log(`程式標出來的：${answers.filter((a) => a.issue).length} 筆`);
console.log(`費用約 US$${cost.toFixed(4)}`);
console.log(report.passed ? '及格' : '沒有及格');
if (!report.passed) Deno.exit(1);
