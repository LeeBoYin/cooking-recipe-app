// 購物清單的純邏輯：分享的文字、要加進清單的、改名與排序、復原、放進廚房時要送什麼。
import { newId } from '@zhusha/core';
import { matchIngredientName, sameItem, type ExistingItem, type StorageZone } from '@zhusha/ingredients';
import type { StockBatch } from '../../data/hooks.ts';
import type { PantryItem } from '../../data/pantry.ts';
import type { NewShoppingItem, ShoppingItem } from '../../data/shopping.ts';
import { zoneOf } from '../pantry/addDrafts.ts';
import { displayName } from '../pantry/labels.ts';

// 資料庫一次最多收這麼多樣
export const BATCH = 100;

// 一行一樣，有備註就接在後面
export function listText(items: readonly ShoppingItem[]): string {
  return items.map((i) => (i.note ? `${displayName(i)} ${i.note}` : displayName(i))).join('\n');
}

// 清單上沒有的才加；彼此重複的只留第一個
export function newShoppingItems(wanted: readonly ExistingItem[], list: readonly ExistingItem[], id: () => string = newId): NewShoppingItem[] {
  const out: NewShoppingItem[] = [];
  for (const w of wanted) {
    if (!w.raw_name || [...list, ...out].some((x) => sameItem(x, w))) continue;
    out.push({ id: id(), raw_name: w.raw_name, ingredient_id: w.ingredient_id });
  }
  return out.slice(0, BATCH);
}

// 改名：沒變（或清空）就不用存；改成清單上已經有的同一種要擋下來。字典在手機重新比對
export type Rename =
  | { kind: 'same' }
  | { kind: 'taken' }
  | { kind: 'save'; patch: { raw_name: string; ingredient_id: string | null } };

export function renameItem(item: ShoppingItem, input: string, list: readonly ShoppingItem[]): Rename {
  const raw_name = input.trim();
  if (!raw_name || raw_name === displayName(item)) return { kind: 'same' };
  const patch = { raw_name, ingredient_id: matchIngredientName(raw_name) };
  if (list.some((x) => x.id !== item.id && sameItem(x, patch))) return { kind: 'taken' };
  return { kind: 'save', patch };
}

// 和資料庫的排序一樣
export function sortItems(list: readonly ShoppingItem[]): ShoppingItem[] {
  return [...list].sort(
    (a, b) => a.sort_key - b.sort_key || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id),
  );
}

export type SortPatch = { id: string; sort_key: number };

// 把一項拖到另一項的位置，回傳要改順序的列：通常只有拖的那一列（取前後兩列的中間值）。
// 前後兩列的值一樣、或中間插不下新的數字時，整張清單重新編號。
export function reorderPatches(list: readonly ShoppingItem[], activeId: string, overId: string): SortPatch[] {
  const from = list.findIndex((x) => x.id === activeId);
  const to = list.findIndex((x) => x.id === overId);
  if (from < 0 || to < 0 || from === to) return [];
  const next = [...list];
  const [moved] = next.splice(from, 1) as [ShoppingItem];
  next.splice(to, 0, moved);
  const before = next[to - 1]?.sort_key;
  const after = next[to + 1]?.sort_key;
  const key =
    before === undefined ? (after as number) - 1 : after === undefined ? before + 1 : (before + after) / 2;
  if ((before === undefined || key > before) && (after === undefined || key < after)) return [{ id: activeId, sort_key: key }];
  return next.flatMap((x, i) => (x.sort_key === i + 1 ? [] : [{ id: x.id, sort_key: i + 1 }]));
}

export function applySort(list: readonly ShoppingItem[], patches: readonly SortPatch[]): ShoppingItem[] {
  const keys = new Map(patches.map((p) => [p.id, p.sort_key]));
  return sortItems(list.map((x) => (keys.has(x.id) ? { ...x, sort_key: keys.get(x.id) as number } : x)));
}

// 加進去的幾樣先畫在清單最後面；真正的順序與時間由資料庫決定，寫完會重讀
export function draftRows(items: readonly NewShoppingItem[], list: readonly ShoppingItem[], kitchenId: string): ShoppingItem[] {
  const last = Math.max(0, ...list.map((x) => x.sort_key));
  const now = new Date().toISOString();
  return items.map((item, i) => ({
    kitchen_id: kitchenId,
    created_by: null,
    updated_by: null,
    created_at: now,
    updated_at: now,
    note: null,
    source: 'manual',
    pantry_item_id: null,
    checked: false,
    sort_key: last + i + 1,
    ...item,
  }));
}

// 把拿掉的項目放回原本的位置（清單上已經有的不重複）
export function putBack(list: readonly ShoppingItem[], rows: readonly ShoppingItem[]): ShoppingItem[] {
  return sortItems([...list, ...rows.filter((r) => !list.some((x) => x.id === r.id))]);
}

// 復原要送給資料庫的內容：同一個 id、備註、位置與勾選
export const restoreItems = (rows: readonly ShoppingItem[]): NewShoppingItem[] =>
  rows.map(({ id, raw_name, ingredient_id, note, sort_key, checked, source, pantry_item_id }) =>
    ({ id, raw_name, ingredient_id, note, sort_key, checked, source, pantry_item_id }));

export function chunks<T>(list: readonly T[], size = BATCH): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

export const findInPantry = (item: ExistingItem, pantry: readonly PantryItem[]): PantryItem | undefined =>
  pantry.find((p) => sameItem(p, item));

// 放哪裡：使用者選的 → 廚房裡現在那一筆 → 上次替同一種食材選的 → 字典預設 → 常溫（和新增食材頁一樣）
export function stockZone(
  item: ShoppingItem,
  chosen: StorageZone | undefined,
  pantry: readonly PantryItem[],
  lastZones: Record<string, StorageZone>,
): StorageZone {
  return zoneOf({ zone: chosen ?? null, ingredient_id: item.ingredient_id }, findInPantry(item, pantry), lastZones);
}

// 勾起來的清單 → 送出的內容。keep 是確認面板裡還勾著（要放進廚房）的 ID，其他只從清單拿掉。
// 廚房已經有的要怎麼更新，由資料庫函式處理。
export function stockBatches(
  checked: readonly ShoppingItem[],
  keep: ReadonlySet<string>,
  chosen: Record<string, StorageZone>,
  pantry: readonly PantryItem[],
  lastZones: Record<string, StorageZone>,
): StockBatch[] {
  const batches: StockBatch[] = [];
  for (let i = 0; i < checked.length; i += BATCH) {
    const batch: StockBatch = { items: [], done: [] };
    for (const item of checked.slice(i, i + BATCH)) {
      if (keep.has(item.id)) batch.items.push({ id: item.id, zone: stockZone(item, chosen[item.id], pantry, lastZones) });
      else batch.done.push(item.id);
    }
    batches.push(batch);
  }
  return batches;
}
