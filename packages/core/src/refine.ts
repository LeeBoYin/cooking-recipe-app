// 和大廚一起寫改食譜（M1d，03〈和大廚一起寫〉）：`ai` 函式 recipe_chat 任務裡「改哪裡」的部分，
// 「模型只回要改的地方 → 程式驗證成變更清單 → 套在目前的食譜上」的規則。前端（套進表單）與 Edge Functions 共用。
import { DICTATION_LIMITS, DICTATION_MAX_CHARS } from './dictation.ts';

export const REFINE_MAX_CHARS = DICTATION_MAX_CHARS; // 修改指令的字數上限（和口述一樣）
export const REFINE_MAX_OPS = 30; // 一次最多改幾處
export const REFINE_FIELDS = ['title', 'story', 'tips', 'servings'] as const;
export type RefineField = (typeof REFINE_FIELDS)[number];
type RefineTextField = Exclude<RefineField, 'servings'>;
export const REFINE_SERVINGS = { min: 1, max: 99 } as const; // 用說的可以改成幾人份
export const REFINE_LIST_OPS = ['replace', 'remove', 'add'] as const;
export type RefineListOp = (typeof REFINE_LIST_OPS)[number];

// 目前的食譜（含編輯頁還沒儲存的欄位）；食材與步驟已去掉空白、略過空的，編號是在這份清單裡的位置（從 1 開始給模型看）
export interface RefineCurrent {
  title: string;
  story: string;
  tips: string;
  servings: number | null;
  ingredients: string[];
  steps: string[];
}

// 模型回傳的原始修改（還沒驗證）。index 是 1 起算的編號：replace、remove 指那一項；add 是「加在第 index 項後面」（0 ＝ 最前面）
export interface RawRefine {
  fields: { field: string; value: string }[];
  ingredients: { op: string; index: number; text: string }[];
  steps: { op: string; index: number; text: string }[];
}

// 驗證過的變更。欄位的 from、to 一律是字串（份量是數字的字串，原本沒有就是空字串）。index 是 0 起算、對應送出去的清單：replace、remove 指那一項；add 的 after 是「加在第 after 項後面」（-1 ＝ 最前面）
export type RefineChange =
  | { kind: 'field'; field: RefineField; from: string; to: string }
  | { kind: 'ingredient' | 'step'; op: 'replace'; index: number; from: string; to: string }
  | { kind: 'ingredient' | 'step'; op: 'remove'; index: number; from: string }
  | { kind: 'ingredient' | 'step'; op: 'add'; after: number; to: string };

export type RefineListChange = Exclude<RefineChange, { kind: 'field' }>;

const len = (s: string): number => [...s].length;
const FIELD_MAX: Record<RefineTextField, number> = { title: DICTATION_LIMITS.title, story: DICTATION_LIMITS.story, tips: DICTATION_LIMITS.tips };
const LIST_MAX = {
  ingredient: { items: DICTATION_LIMITS.ingredients, chars: DICTATION_LIMITS.ingredient },
  step: { items: DICTATION_LIMITS.steps, chars: DICTATION_LIMITS.step },
} as const;

function listChanges(
  kind: 'ingredient' | 'step',
  current: readonly string[],
  ops: RawRefine['ingredients'],
): RefineChange[] {
  const { items: maxItems, chars } = LIST_MAX[kind];
  const out: RefineChange[] = [];
  const touched = new Set<number>(); // 同一項只採用第一個 replace／remove
  let remaining = current.length;
  for (const o of ops) {
    const text = o.text.trim();
    if (o.op === 'add') {
      if (!Number.isInteger(o.index) || o.index < 0 || o.index > current.length || text === '' || len(text) > chars) continue;
      if (remaining + 1 > maxItems) continue;
      if (out.some((c) => c.kind === kind && c.op === 'add' && c.to === text)) continue;
      out.push({ kind, op: 'add', after: o.index - 1, to: text });
      remaining++;
    } else if (o.op === 'replace' || o.op === 'remove') {
      const i = o.index - 1;
      const from = current[i];
      if (!Number.isInteger(o.index) || from === undefined || touched.has(i)) continue;
      if (o.op === 'remove') {
        touched.add(i);
        out.push({ kind, op: 'remove', index: i, from });
        remaining--;
      } else if (text !== '' && len(text) <= chars && text !== from.trim()) {
        touched.add(i);
        out.push({ kind, op: 'replace', index: i, from, to: text });
      }
    }
  }
  return out;
}

// 欄位改成的值；不能用的回 null（份量不是 1–99 的整數、超過長度、標題清空）
function fieldValue(field: RefineField, value: string): string | null {
  const to = value.trim();
  if (field === 'servings') {
    const n = /^\d{1,2}$/.test(to) ? Number(to) : 0;
    return n >= REFINE_SERVINGS.min && n <= REFINE_SERVINGS.max ? String(n) : null;
  }
  if (len(to) > FIELD_MAX[field] || (field === 'title' && to === '')) return null;
  return to;
}

// 模型的輸出 → 驗證過的變更清單。編號對不上、改成一樣的值、超過長度或數量上限的通通丟掉；
// 欄位只能是標題、心得、料理筆記、份量（心得與料理筆記改成空字串＝清掉；標題與份量不能清空）。
export function refineChanges(current: RefineCurrent, raw: RawRefine): RefineChange[] {
  const changes: RefineChange[] = [];
  const seen = new Set<string>();
  for (const f of raw.fields) {
    if (!(REFINE_FIELDS as readonly string[]).includes(f.field)) continue;
    const field = f.field as RefineField;
    if (seen.has(field)) continue;
    const to = fieldValue(field, f.value);
    const from = field === 'servings' ? String(current.servings ?? '') : current[field];
    if (to === null || to === from.trim()) continue;
    seen.add(field);
    changes.push({ kind: 'field', field, from, to });
  }
  changes.push(...listChanges('ingredient', current.ingredients, raw.ingredients), ...listChanges('step', current.steps, raw.steps));
  return changes.slice(0, REFINE_MAX_OPS);
}

export interface RefineApplied {
  recipe: RefineCurrent;
  // 套用後每一項原本是第幾項（0 起算）；null 是新加的。用來把「套用前的編號」換成「套用後的編號」
  ingredientOrigins: (number | null)[];
  stepOrigins: (number | null)[];
}

function applyList(
  kind: 'ingredient' | 'step',
  current: readonly string[],
  changes: readonly RefineChange[],
): { items: string[]; origins: (number | null)[] } {
  const mine = changes.filter((c): c is RefineListChange => c.kind === kind);
  const items: string[] = [];
  const origins: (number | null)[] = [];
  const addAfter = (after: number) => {
    for (const c of mine) {
      if (c.op !== 'add' || c.after !== after) continue;
      items.push(c.to);
      origins.push(null);
    }
  };
  addAfter(-1);
  current.forEach((text, i) => {
    const change = mine.find((c) => c.op !== 'add' && c.index === i);
    if (change?.op !== 'remove') {
      items.push(change?.op === 'replace' ? change.to : text);
      origins.push(i);
    }
    addAfter(i);
  });
  return { items, origins };
}

// 把驗證過的變更套在目前的食譜上（順序和手機套進表單一樣）
export function applyRefineChanges(current: RefineCurrent, changes: readonly RefineChange[]): RefineApplied {
  const recipe: RefineCurrent = { ...current };
  for (const c of changes) {
    if (c.kind !== 'field') continue;
    if (c.field === 'servings') recipe.servings = Number(c.to);
    else recipe[c.field] = c.to;
  }
  const ingredients = applyList('ingredient', current.ingredients, changes);
  const steps = applyList('step', current.steps, changes);
  recipe.ingredients = ingredients.items;
  recipe.steps = steps.items;
  return { recipe, ingredientOrigins: ingredients.origins, stepOrigins: steps.origins };
}
