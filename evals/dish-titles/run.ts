// 菜名考題：把 cases.json 的菜名丟進資料庫裡真正的比對函式（private.match_dish、private.match_dish_suffix），看認對幾題。
// 規則只有資料庫一份，這裡不另外寫。只對本機資料庫跑（supabase db query 預設連本機），不叫 AI、不花錢。
// 用法：node evals/dish-titles/run.ts [--list]；要先匯入目前的字典（README）。
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { grade, summarize, type Case } from './grade.ts';

const read = (name: string) => JSON.parse(readFileSync(new URL(name, import.meta.url), 'utf8'));
const cases: Case[] = read('./cases.json');
const baseline: { minRight: number; maxWrong: number } = read('./baseline.json');

const tag = '$cases$';
const titles = JSON.stringify(cases.map((c) => c.title));
if (titles.includes(tag)) throw new Error(`考題不能包含 ${tag}`);
const sql = `select t.n, coalesce(private.match_dish(t.title), private.match_dish_suffix(t.title)) as dish_id
from jsonb_array_elements_text(${tag}${titles}${tag}::jsonb) with ordinality as t(title, n) order by t.n`;
const out = execFileSync('supabase', ['db', 'query', '--output', 'json', sql], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
const parsed = JSON.parse(out);
const rows: { n: number; dish_id: string | null }[] = Array.isArray(parsed) ? parsed : parsed.rows;
if (!Array.isArray(rows) || rows.length !== cases.length) throw new Error('資料庫回傳的筆數和考題不同');

const graded = cases.map((c, i) => ({ ...c, got: rows[i]!.dish_id, grade: grade(c, rows[i]!.dish_id) }));
const s = summarize(graded);
const line = (name: string, x: { right: number; missed: number; wrong: number; total: number }) => `| ${name} | ${x.total} | ${x.right} | ${x.missed} | ${x.wrong} |`;
const table = [
  '| 種類 | 題數 | 對 | 漏掉（該對到卻是空的） | 認錯 |',
  '|---|---|---|---|---|',
  ...Object.entries(s.byKind).map(([k, x]) => line(k, x)),
  line('**合計**', s.all),
].join('\n');
console.log(table);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## 菜名考題（只有程式比對，不含 AI）\n\n${table}\n`);

const failed = s.all.right < baseline.minRight || s.all.wrong > baseline.maxWrong;
if (failed || process.argv.includes('--list'))
  for (const g of graded) if (g.grade !== 'right') console.log(`${g.grade === 'wrong' ? '認錯' : '漏掉'}\t${g.title}\t應該是 ${g.dish ?? '空的'}\t實際 ${g.got ?? '空的'}`);
if (failed) {
  console.error(`比基準差：對 ${s.all.right}（至少 ${baseline.minRight}）、認錯 ${s.all.wrong}（最多 ${baseline.maxWrong}）`);
  process.exit(1);
}
