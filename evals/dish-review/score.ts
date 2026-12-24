// 每月檢討字典（dish_review）的考題：格式檢查、組成送給 AI 的內容、評分。純邏輯，不碰網路。說明見同資料夾的 README.md。
import { foldTerm, normalizeTerm } from '../../packages/core/src/index.ts';
import { dishes } from '../../packages/dishes/src/index.ts';
import type { DictionaryDish, Kind, ReviewName, Suggestion } from '../../supabase/functions/background-jobs/dish-review.ts';

export interface DishReviewCase {
  id: string;
  name: string;
  kind: Kind; // 人工標的正確分類
  dishId?: string; // 補別名才有：該補到哪一道
  removeAlias?: boolean; // 字典裡本來就有的別名：出題時先從字典拿掉
}

// 及格：分類對的比例，與「補別名」指錯菜的題數
export const PASS = { minKindAccuracy: 0.85, maxWrongDish: 1 };
const KINDS: Kind[] = ['alias', 'new_dish', 'too_broad', 'not_dish'];

const active = dishes.filter((d) => !d.deprecated);
const chars = (s: string) => [...s];

// 出題用的字典：拿掉 removeAlias 的說法（含只差異體字的）
export function buildDictionary(cases: DishReviewCase[]): (DictionaryDish & { aliases: string[] })[] {
  const removed = new Set(cases.filter((c) => c.removeAlias).map((c) => foldTerm(c.name)));
  return active.map((d) => {
    const aliases = d.aliases.filter((a) => !removed.has(foldTerm(a)));
    return { id: d.id, name: d.name, aliases, terms: [...new Set([d.name, ...aliases].map(normalizeTerm))] };
  });
}

function similarity(a: string, b: string): number {
  const grams = (s: string) => new Set([...chars(s), ...chars(s).slice(1).map((c, i) => chars(s)[i] + c)]);
  const [x, y] = [grams(a), grams(b)];
  const shared = [...x].filter((g) => y.has(g)).length;
  return shared / (x.size + y.size - shared);
}

// 近似資料庫的 private.dish_candidates：菜名裡出現的字典菜（長的先），再照相似度補，最多 8 道
export function buildNames(cases: DishReviewCase[]): ReviewName[] {
  const dictionary = buildDictionary(cases);
  return cases.map((c) => {
    const q = normalizeTerm(c.name);
    const ranked = dictionary
      .map((d) => ({
        d,
        inside: Math.max(0, ...d.terms.filter((t) => chars(t).length >= 2 && q.includes(t)).map((t) => chars(t).length)),
        score: Math.max(...d.terms.map((t) => (chars(q).length >= 2 && t.includes(q) ? 1 : similarity(q, t)))),
      }))
      .filter((x) => x.inside > 0 || x.score >= 0.2)
      .sort((a, b) => b.inside - a.inside || b.score - a.score || a.d.id.localeCompare(b.d.id));
    return { key: c.id, name: c.name, candidates: ranked.slice(0, 8).map(({ d }) => ({ id: d.id, name: d.name, aliases: d.aliases.slice(0, 5) })) };
  });
}

// 回傳錯誤清單；空的就是可以用
export function validateCases(cases: DishReviewCase[]): string[] {
  const errors: string[] = [];
  const owners = new Map(buildDictionary(cases).flatMap((d) => d.terms.map((t) => [foldTerm(t), d.id] as const)));
  const names = buildNames(cases);
  if (new Set(cases.map((c) => c.id)).size !== cases.length) errors.push('id 重複');
  cases.forEach((c, i) => {
    if (!KINDS.includes(c.kind)) errors.push(`${c.id}：kind`);
    if ((c.kind === 'alias') !== (c.dishId !== undefined)) errors.push(`${c.id}：補別名才要有 dishId`);
    if (owners.has(foldTerm(c.name))) errors.push(`${c.id}：已經在字典裡（${owners.get(foldTerm(c.name))}）`);
    if (c.dishId && !names[i].candidates.some((x) => x.id === c.dishId)) errors.push(`${c.id}：候選裡沒有正確答案 ${c.dishId}`);
  });
  return errors;
}

export interface Report {
  total: number;
  kindCorrect: number;
  kindAccuracy: number;
  wrongDish: string[]; // 指到不對的菜，或不該補別名卻指了一道
  wrongKind: { id: string; expected: Kind; got: Kind | null }[]; // null：沒有答案（那一批失敗）
  passed: boolean;
}

// key 是考題的 id。沒答到的算錯；被程式標出來的一樣照 AI 的答案算
export function score(cases: DishReviewCase[], answers: Suggestion[]): Report {
  const byId = new Map(answers.map((a) => [a.key, a]));
  const wrongKind = cases.filter((c) => byId.get(c.id)?.kind !== c.kind).map((c) => ({ id: c.id, expected: c.kind, got: byId.get(c.id)?.kind ?? null }));
  const wrongDish = cases.filter((c) => {
    const a = byId.get(c.id);
    return a?.kind === 'alias' && a.dish_id !== (c.dishId ?? null);
  }).map((c) => c.id);
  const kindCorrect = cases.length - wrongKind.length;
  const kindAccuracy = cases.length === 0 ? 0 : kindCorrect / cases.length;
  return { total: cases.length, kindCorrect, kindAccuracy, wrongDish, wrongKind, passed: kindAccuracy >= PASS.minKindAccuracy && wrongDish.length <= PASS.maxWrongDish };
}
