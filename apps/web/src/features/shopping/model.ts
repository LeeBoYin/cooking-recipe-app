// 購物清單的純邏輯：複製成文字、要加進清單的、放進廚房時要送什麼。
import { newId } from '@zhusha/core';
import { sameItem, type ExistingItem, type StorageZone } from '@zhusha/ingredients';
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
// 廚房已經有的：字典食材照常放進去（更新日期、取消快用完了），放哪裡改了要另外寫；
// 對不到字典的只改原本那一筆，不再多一筆。
export function stockBatches(
  checked: readonly ShoppingItem[],
  keep: ReadonlySet<string>,
  chosen: Record<string, StorageZone>,
  pantry: readonly PantryItem[],
  lastZones: Record<string, StorageZone>,
): StockBatch[] {
  const batches: StockBatch[] = [];
  for (let i = 0; i < checked.length; i += BATCH) {
    const batch: StockBatch = { updates: [], items: [], done: [] };
    for (const item of checked.slice(i, i + BATCH)) {
      if (!keep.has(item.id)) {
        batch.done.push(item.id);
        continue;
      }
      const zone = stockZone(item, chosen[item.id], pantry, lastZones);
      const existing = findInPantry(item, pantry);
      if (existing && !(existing.ingredient_id && item.ingredient_id)) {
        batch.done.push(item.id);
        if (existing.running_low || existing.zone !== zone) batch.updates.push({ id: existing.id, zone, running_low: false });
        continue;
      }
      batch.items.push({ id: item.id, zone });
      // 同一樣食材只能改一次（清單上不會有兩項對到同一筆字典食材）
      if (existing && existing.zone !== zone) batch.updates.push({ id: existing.id, zone });
    }
    batches.push(batch);
  }
  return batches;
}
