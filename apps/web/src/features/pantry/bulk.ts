// 食材一次選好幾樣的批次動作（02 C〈一次選好幾樣〉）：每個動作要送什麼、怎麼復原。不碰網路與畫面。
import { newId, type TrackProps } from '@zhusha/core';
import { sameItem, type ExistingItem } from '@zhusha/ingredients';
import type { PantryChanges, PantryItem, PantryItemUpdate } from '../../data/pantry.ts';
import type { NewShoppingItem } from '../../data/shopping.ts';
import { chunks } from '../shopping/model.ts';

export type BulkFlag = 'want_to_use_soon' | 'running_low';

// 全部都已經有這個標記時，按下去是取消
export const allFlagged = (selected: readonly PantryItem[], flag: BulkFlag): boolean =>
  selected.length > 0 && selected.every((i) => i[flag]);

const changes = (patch: Partial<PantryChanges>): PantryChanges => ({ add: [], update: [], ...patch });
const updates = (list: PantryItemUpdate[]): PantryChanges[] => chunks(list).map((update) => changes({ update }));

// 標記或取消：只改原本不一樣的；復原是改回原本的值
export function flagPlan(selected: readonly PantryItem[], flag: BulkFlag) {
  const value = !allFlagged(selected, flag);
  const changed = selected.filter((i) => i[flag] !== value);
  const patch = (v: boolean) => changed.map((i) => ({ id: i.id, [flag]: v }));
  const name = flag === 'want_to_use_soon' ? 'use_soon' : 'running_low';
  const action: TrackProps<'pantry.bulk'>['action'] = value ? name : `clear_${name}`;
  return { value, action, count: changed.length, apply: updates(patch(value)), undo: updates(patch(!value)) };
}

// 加到購物清單：清單上已經有的（含這次選到兩樣一樣的）跳過。added 是新項目的 ID，復原時刪掉
export type ShoppingSource = Pick<PantryItem, 'id' | 'raw_name' | 'ingredient_id'>;

export function shoppingPlan(selected: readonly ShoppingSource[], list: readonly ExistingItem[], id: () => string = newId) {
  const wanted: NewShoppingItem[] = [];
  for (const item of selected) {
    if ([...list, ...wanted].some((x) => sameItem(x, item))) continue;
    wanted.push({ id: id(), raw_name: item.raw_name, ingredient_id: item.ingredient_id, pantry_item_id: item.id });
  }
  return {
    apply: chunks(wanted).map((shopping) => changes({ shopping })),
    added: wanted.map((w) => w.id),
    skipped: selected.length - wanted.length,
  };
}

export function removePlan(selected: readonly PantryItem[]) {
  const ids = selected.map((i) => i.id);
  return { apply: chunks(ids).map((remove) => changes({ remove })), undo: chunks(ids) };
}
