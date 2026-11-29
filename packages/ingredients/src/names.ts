// 一個輸入框打好幾樣食材：切開、對字典、標出廚房或清單已經有的。新增食材頁和購物清單共用。
// 只用標準 TypeScript。
import ingredientsData from '../data/ingredients.json' with { type: 'json' };
import type { Ingredient } from './types.ts';

// 一樣食材名稱的長度上限（資料庫的 raw_name）
export const MAX_ITEM_NAME_LENGTH = 60;

// 隔開兩樣食材的字：空白（含全形）、換行、逗號、頓號
const SEPARATORS = /[\s,，、]+/u;

const normalize = (text: string): string => text.normalize('NFKC').trim().toLowerCase();

// 名稱優先於別名；停用的食材不比
const byName = new Map<string, string>();
const byAlias = new Map<string, string>();
for (const item of ingredientsData as Ingredient[]) {
  if (item.deprecated) continue;
  for (const n of Object.values(item.name)) if (!byName.has(normalize(n))) byName.set(normalize(n), item.id);
  for (const n of Object.values(item.aliases).flat()) if (!byAlias.has(normalize(n))) byAlias.set(normalize(n), item.id);
}

// 只認名稱或別名完全相同（不分大小寫、全形半形）。不用模糊比對：猜錯比標成自訂更麻煩
export function matchIngredientName(name: string): string | null {
  const n = normalize(name);
  return byName.get(n) ?? byAlias.get(n) ?? null;
}

export function splitIngredientNames(input: string): string[] {
  return input
    .split(SEPARATORS)
    .map((s) => [...s].slice(0, MAX_ITEM_NAME_LENGTH).join(''))
    .filter(Boolean);
}

// 手邊已經有的一樣（廚房的食材、購物清單的一項）
export type ExistingItem = { ingredient_id: string | null; raw_name: string };

// 是不是同一樣：兩邊都對到字典就比 ID，否則比名稱
export function sameItem(a: ExistingItem, b: ExistingItem): boolean {
  if (a.ingredient_id && b.ingredient_id) return a.ingredient_id === b.ingredient_id;
  return normalize(a.raw_name) === normalize(b.raw_name);
}

export type ParsedName<T extends ExistingItem = ExistingItem> = ExistingItem & {
  existing: T | undefined; // 已經有的那一筆
};

// 切開、對字典、去掉重複（同一樣的不同叫法只留第一個），保留打字的順序
export function parseIngredientNames<T extends ExistingItem>(input: string, existing: readonly T[] = []): ParsedName<T>[] {
  const out: ParsedName<T>[] = [];
  for (const raw_name of splitIngredientNames(input)) {
    const item = { ingredient_id: matchIngredientName(raw_name), raw_name };
    if (out.some((o) => sameItem(o, item))) continue;
    out.push({ ...item, existing: existing.find((e) => sameItem(e, item)) });
  }
  return out;
}
