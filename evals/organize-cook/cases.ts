// 評估集的格式與讀取（organize_cook；03〈品質評估〉）。純邏輯，不碰網路。
// 一組案例 = 一筆紀錄 + 它的比較對象 + 人工標好的正確答案。檔案格式見同資料夾的 README.md。
import { dishes } from '../../packages/dishes/src/index.ts';
import { equipmentTypes, techniques } from '../../packages/equipment/src/index.ts';
import { ingredients } from '../../packages/ingredients/src/index.ts';
import { type Candidate, type Change, type Distance, normalizeText, type Op, type OrganizeContext } from '../../supabase/functions/background-jobs/organize.ts';

export type CaseKind = 'follow' | 'same_version' | 'ancestor_only' | 'solo';
export const CASE_KINDS: CaseKind[] = ['follow', 'same_version', 'ancestor_only', 'solo'];

// 標準答案裡的一項改動：用 op 加字典 ID 比對（label 是 AI 的說法，不比）
export interface ExpectedChange {
  op: Op;
  ingredientId?: string;
  replacesIngredientId?: string;
  techniqueId?: string;
  equipmentTypeId?: string;
}

export interface EvalCase {
  id: string;
  kind: CaseKind;
  note?: string;
  cook: { title: string; body: string };
  compare: { title: string; body: string }[];
  ancestors: string[];
  hasDish: boolean;
  // 省略就由程式依字典與文字挑（和資料庫的挑法近似）；要固定候選時寫 ID，名稱與別名取自字典
  candidates?: { dishes?: string[]; ingredients?: string[]; techniques?: string[]; equipment?: string[] };
  expected: {
    // 正確的一道菜：字典 ID，或 null（字典裡沒有）；hasDish 為真時不評這一項
    dishId?: string | null;
    changes: ExpectedChange[];
    // 有比較對象時的正確答案；沒有比較對象時一律評 null
    distance?: Distance | null;
  };
}

export interface CaseFile {
  schemaVersion: 1;
  cases: EvalCase[];
}

const OPS = ['add', 'remove', 'replace', 'more', 'less', 'technique', 'equipment', 'other'];
const DISTANCES = ['same', 'tweak', 'major', 'remix'];
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

// 回傳錯誤清單（只有位置，不含案例的文字）；空的就是格式正確
export function validateCaseFile(raw: unknown): string[] {
  const errors: string[] = [];
  if (!isObj(raw) || raw.schemaVersion !== 1 || !Array.isArray(raw.cases)) return ['檔案要是 { schemaVersion: 1, cases: [...] }'];
  const seen = new Set<string>();
  raw.cases.forEach((c, i) => {
    const at = `cases[${i}]`;
    if (!isObj(c)) return void errors.push(`${at}: 不是物件`);
    if (typeof c.id !== 'string' || c.id === '') errors.push(`${at}.id`);
    else if (seen.has(c.id)) errors.push(`${at}.id: 重複`);
    else seen.add(c.id);
    if (!CASE_KINDS.includes(c.kind as CaseKind)) errors.push(`${at}.kind`);
    if (!isObj(c.cook) || typeof c.cook.title !== 'string' || typeof c.cook.body !== 'string') errors.push(`${at}.cook`);
    if (!Array.isArray(c.compare) || !c.compare.every((x) => isObj(x) && typeof x.title === 'string' && typeof x.body === 'string')) errors.push(`${at}.compare`);
    else if (c.compare.length > 3) errors.push(`${at}.compare: 最多 3 筆`);
    else if ((c.kind === 'ancestor_only' || c.kind === 'solo') && c.compare.length > 0) errors.push(`${at}.compare: ${c.kind} 沒有比較對象`);
    else if ((c.kind === 'follow' || c.kind === 'same_version') && c.compare.length === 0) errors.push(`${at}.compare: ${c.kind} 要有比較對象`);
    if (!Array.isArray(c.ancestors) || !c.ancestors.every((x) => typeof x === 'string')) errors.push(`${at}.ancestors`);
    if (typeof c.hasDish !== 'boolean') errors.push(`${at}.hasDish`);
    if (!isObj(c.expected) || !Array.isArray(c.expected.changes)) {
      errors.push(`${at}.expected`);
      return;
    }
    const e = c.expected;
    if ('dishId' in e && e.dishId !== null && (typeof e.dishId !== 'string' || !dishes.some((d) => d.id === e.dishId))) errors.push(`${at}.expected.dishId: 不在字典裡`);
    if (c.hasDish === false && !('dishId' in e)) errors.push(`${at}.expected.dishId: 版本還沒有一道菜時要標（字典 ID 或 null）`);
    if ('distance' in e && e.distance !== null && !DISTANCES.includes(e.distance as string)) errors.push(`${at}.expected.distance`);
    if (Array.isArray(c.compare) && c.compare.length > 0 && !('distance' in e)) errors.push(`${at}.expected.distance: 有比較對象時要標`);
    (e.changes as unknown[]).forEach((ch, j) => {
      if (!isObj(ch) || !OPS.includes(ch.op as string)) return void errors.push(`${at}.expected.changes[${j}].op`);
      const checks: [string, string, { id: string }[]][] = [
        ['ingredientId', 'ingredient', ingredients], ['replacesIngredientId', 'ingredient', ingredients],
        ['techniqueId', 'technique', techniques], ['equipmentTypeId', 'equipment', equipmentTypes],
      ];
      for (const [key, , dict] of checks) {
        if (key in ch && !dict.some((d) => d.id === ch[key])) errors.push(`${at}.expected.changes[${j}].${key}: 不在字典裡`);
      }
    });
    if (isObj(c.candidates)) {
      const pools: [string, { id: string }[]][] = [['dishes', dishes], ['ingredients', ingredients], ['techniques', techniques], ['equipment', equipmentTypes]];
      for (const [key, dict] of pools) {
        const list = c.candidates[key];
        if (list !== undefined && (!Array.isArray(list) || !list.every((id) => dict.some((d) => d.id === id)))) errors.push(`${at}.candidates.${key}`);
      }
    }
  });
  return errors;
}

const termsOf = (name: string, aliases: string[]) => [...new Set([name, ...aliases].map(normalizeText))].filter((t) => t !== '');

function pick<T extends { id: string; name: string; aliases: string[] }>(dict: T[], ids: string[]): Candidate[] {
  return ids.flatMap((id) => {
    const d = dict.find((x) => x.id === id);
    return d ? [{ id: d.id, name: d.name, terms: termsOf(d.name, d.aliases) }] : [];
  });
}

// 不指定候選時，依文字從字典挑：食材、手法、廚具的名稱或別名出現在所有文字裡的（名稱長的先，合計 60 個）；
// 一道菜是菜名和字典的名稱／別名互相包含的（最多 10 道）。資料庫用相似度排序，這裡只用「包含」，所以是近似。
export function deriveCandidates(c: EvalCase) {
  const all = normalizeText([c.cook.title, c.cook.body, ...c.compare.flatMap((x) => [x.title, x.body]), ...c.ancestors].join(' '));
  const hits: { kind: 'ingredients' | 'techniques' | 'equipment'; c: Candidate; hit: number }[] = [];
  const scan = (kind: 'ingredients' | 'techniques' | 'equipment', dict: { id: string; name: string; aliases: string[]; deprecated?: boolean }[]) => {
    for (const d of dict) {
      if (d.deprecated) continue;
      const terms = termsOf(d.name, d.aliases);
      const hit = Math.max(0, ...terms.filter((t) => all.includes(t)).map((t) => [...t].length));
      if (hit > 0) hits.push({ kind, c: { id: d.id, name: d.name, terms }, hit });
    }
  };
  scan('ingredients', ingredients);
  scan('techniques', techniques);
  scan('equipment', equipmentTypes);
  hits.sort((a, b) => b.hit - a.hit || a.kind.localeCompare(b.kind) || a.c.id.localeCompare(b.c.id));
  const top = hits.slice(0, 60);

  const q = normalizeText(c.cook.title.trim());
  const dishHits = dishes.filter((d) => !d.deprecated && q !== '' && termsOf(d.name, d.aliases).some((t) => [...t].length >= 2 && (q.includes(t) || t.includes(q))))
    .sort((a, b) => a.id.localeCompare(b.id)).slice(0, 10);
  return {
    dishes: dishHits.map((d) => ({ id: d.id, name: d.name })),
    ingredients: top.filter((h) => h.kind === 'ingredients').map((h) => h.c),
    techniques: top.filter((h) => h.kind === 'techniques').map((h) => h.c),
    equipment: top.filter((h) => h.kind === 'equipment').map((h) => h.c),
  };
}

// 案例 → organize_cook_context 的格式（和 Edge Function 收到的一樣）
export function buildContext(c: EvalCase): OrganizeContext {
  const derived = deriveCandidates(c);
  const fixed = c.candidates;
  return {
    empty: false,
    user_id: 'eval-user',
    cook_id: c.id,
    text_hash: 'eval',
    cook: { title: c.cook.title, body: c.cook.body.slice(0, 3000) },
    ancestors: c.ancestors,
    compare: c.compare.map((x, i) => ({ id: `${c.id}-src${i + 1}`, title: x.title, body: x.body.slice(0, 2000) })),
    compare_ids: c.compare.map((_, i) => `${c.id}-src${i + 1}`),
    has_dish: c.hasDish,
    dishes: c.hasDish ? [] : fixed?.dishes ? dishes.filter((d) => fixed.dishes!.includes(d.id)).map((d) => ({ id: d.id, name: d.name })) : derived.dishes,
    ingredients: fixed?.ingredients ? pick(ingredients, fixed.ingredients) : derived.ingredients,
    techniques: fixed?.techniques ? pick(techniques, fixed.techniques) : derived.techniques,
    equipment: fixed?.equipment ? pick(equipmentTypes, fixed.equipment) : derived.equipment,
  };
}

export type { Change };
