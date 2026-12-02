// 一道菜的字典檢查：硬性規則不過就結束碼 1；其餘列成「要你決定」的清單（給 PR 審查用）。
// 用法：node scripts/check-dishes.ts
// 硬性規則（ID 格式、重複、別名衝突、近親雙向）vitest 也會測；這裡多了數量與「可能不該收」的提醒。
import { findSharedTerms, normalizeTerm } from '../packages/core/src/index.ts';
import { dishes } from '../packages/dishes/src/index.ts';

const MIN = 800;
const MAX = 1000;
const errors: string[] = [];
const ids = new Set<string>();
for (const d of dishes) {
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(d.id)) errors.push(`ID 格式不對：${d.id}`);
  if (ids.has(d.id)) errors.push(`ID 重複：${d.id}`);
  ids.add(d.id);
}
for (const [term, owners] of findSharedTerms(dishes)) errors.push(`同一個說法在多道菜：「${term}」→ ${owners.join('、')}`);
const byId = new Map(dishes.map((d) => [d.id, d]));
for (const d of dishes)
  for (const r of d.relativeIds) {
    if (!byId.has(r)) errors.push(`近親不存在：${d.id} → ${r}`);
    else if (!byId.get(r)!.relativeIds.includes(d.id)) errors.push(`近親沒有雙向：${d.id} → ${r}`);
  }
if (dishes.length < MIN || dishes.length > MAX) errors.push(`數量 ${dishes.length}，應在 ${MIN}～${MAX} 之間`);

// 以下是提醒，不擋
const decide: string[] = [];
const versionWords = /氣炸鍋|電鍋|快速|懶人|阿嬤|媽媽|簡易|自製|家庭版|版$|\s/;
for (const d of dishes) if (versionWords.test(d.name)) decide.push(`名稱像「版本」而不是另一道菜：${d.id}「${d.name}」`);

// 異體字折疊後撞名（蕃／番、裡／裏、台／臺）
const fold = (s: string) => normalizeTerm(s).replace(/蕃/g, '番').replace(/臺/g, '台').replace(/裏/g, '裡').replace(/豆乾/g, '豆干');
const folded = new Map<string, string[]>();
for (const d of dishes) {
  const k = fold(d.name);
  folded.set(k, [...(folded.get(k) ?? []), d.id]);
}
for (const [k, v] of folded) if (v.length > 1) decide.push(`異體字折疊後名稱相同：「${k}」→ ${v.join('、')}`);

// 名稱只多或少一個字（例：涼拌高麗菜／涼拌高麗菜絲），而且不是近親：可能是同一道菜
const names = dishes.map((d) => [d.id, fold(d.name)] as const);
for (let i = 0; i < names.length; i++)
  for (let j = i + 1; j < names.length; j++) {
    const [a, an] = names[i]!;
    const [b, bn] = names[j]!;
    if (Math.abs(an.length - bn.length) !== 1 || Math.min(an.length, bn.length) < 4) continue;
    const [s, l] = an.length <= bn.length ? [an, bn] : [bn, an];
    const oneApart = [...l].some((_, k) => l.slice(0, k) + l.slice(k + 1) === s);
    if (oneApart && !byId.get(a)!.relativeIds.includes(b)) decide.push(`名稱只差一個字（多或少）、也不是近親：${a}「${byId.get(a)!.name}」↔ ${b}「${byId.get(b)!.name}」`);
  }

const orphans = dishes.filter((d) => d.relativeIds.length === 0).length;
console.log(`一道菜 ${dishes.length} 道；別名共 ${dishes.reduce((n, d) => n + d.aliases.length, 0)} 個；沒有近親的 ${orphans} 道`);
if (errors.length) console.log(`\n不通過（${errors.length}）：\n- ${errors.join('\n- ')}`);
console.log(`\n要你決定（${decide.length}）：${decide.length ? '\n- ' + decide.join('\n- ') : '（沒有）'}`);
process.exit(errors.length ? 1 : 0);
