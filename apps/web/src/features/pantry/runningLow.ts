// 快用完了順便加到購物清單（個人的選項，02 C〈快用完了順便加到購物清單〉）：這次的改動要帶哪些
// p_shopping。不碰網路與畫面。
import { newId } from '@zhusha/core';
import type { ExistingItem } from '@zhusha/ingredients';
import type { PantryChanges } from '../../data/pantry.ts';
import type { NewShoppingItem } from '../../data/shopping.ts';
import { shoppingPlan, type ShoppingSource } from './bulk.ts';

// 一樣食材這次「快用完了」原本是什麼、改完是什麼。id 是食材的 ID（還沒新增的用新增時要帶的那一個）
export type LowChange = ShoppingSource & { was: boolean; now: boolean };

export type LowShopping = {
  shopping: NewShoppingItem[]; // 要加進清單的
  added: ShoppingSource[]; // 對應的食材（提示裡的名稱）
};

// 只算從「沒有」變成「快用完了」的；清單上已經有的跳過。沒有任何一樣剛變成快用完了時回 null
export function lowShopping(
  changes: readonly LowChange[],
  list: readonly ExistingItem[],
  id: () => string = newId,
): LowShopping | null {
  const newlyLow = changes.filter((c) => !c.was && c.now);
  if (newlyLow.length === 0) return null;
  const shopping = shoppingPlan(newlyLow, list, id).apply.flatMap((batch) => batch.shopping ?? []);
  const added = shopping.map((s) => newlyLow.find((c) => c.id === s.pantry_item_id) as LowChange);
  return { shopping, added };
}

// 把要加的項目放進「改到那樣食材」的同一批，兩邊一起成功或一起不做
export function withShopping(batches: readonly PantryChanges[], shopping: readonly NewShoppingItem[]): PantryChanges[] {
  return batches.map((batch) => {
    const ids = new Set([...batch.add, ...batch.update].map((x) => x.id));
    const own = shopping.filter((s) => s.pantry_item_id && ids.has(s.pantry_item_id));
    return own.length > 0 ? { ...batch, shopping: own } : batch;
  });
}
