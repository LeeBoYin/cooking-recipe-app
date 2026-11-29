// 整理卡的純邏輯（M1c，02 C〈用說的管理食材〉）：送出去的食材、「還在嗎？」挑哪一樣、
// 哪些列勾著、自動加進購物清單的列、使用者改過的列，以及「就這樣更新」要送什麼。不碰網路與畫面。
import {
  PANTRY_NAME_MAX,
  PANTRY_VOICE_MAX_ITEMS,
  type PantryAdd,
  type PantryCurrentItem,
  type PantryProposal,
  type PantryUpdate,
} from '@zhusha/core';
import { getIngredient, sameItem, type ExistingItem, type StorageZone } from '@zhusha/ingredients';
import type { PantryChanges, PantryItem } from '../../../data/pantry.ts';
import type { ShoppingItem } from '../../../data/shopping.ts';
import { zoneOf } from '../addDrafts.ts';
import { daysBetween } from '../dates.ts';
import { displayName } from '../labels.ts';

// 送給大廚的食材清單：最多 300 樣（清單本身是加入日期新的在前面）
export function toCurrent(items: readonly PantryItem[]): PantryCurrentItem[] {
  return items.slice(0, PANTRY_VOICE_MAX_ITEMS).map((i) => ({
    id: i.id,
    name: [...displayName(i)].slice(0, PANTRY_NAME_MAX).join(''),
    ingredient_id: i.ingredient_id,
    zone: i.zone as StorageZone,
    want_to_use_soon: i.want_to_use_soon,
    running_low: i.running_low,
    expires_at: i.expires_at,
    added_on: i.added_on,
  }));
}

export const STILL_THERE_AGE_DAYS = 14; // 加入超過幾天才問
export const STILL_THERE_AGAIN_DAYS = 30; // 幾天內問過就不再問

// 「還在嗎？」最多一樣：冷藏的生鮮、加入超過 14 天、30 天內沒問過；放最久的那一樣
export function stillThereCandidate(items: readonly PantryItem[], today: string): PantryItem | undefined {
  return items
    .filter(
      (i) =>
        i.zone === 'fridge' &&
        getIngredient(i.ingredient_id)?.isPerishable === true &&
        daysBetween(i.added_on, today) > STILL_THERE_AGE_DAYS &&
        (!i.still_there_asked_on || daysBetween(i.still_there_asked_on, today) > STILL_THERE_AGAIN_DAYS),
    )
    .sort((a, b) => a.added_on.localeCompare(b.added_on))[0];
}

export const rowKey = {
  add: (a: { name: string }) => `add:${a.name}`,
  update: (u: { id: string }) => `update:${u.id}`,
  remove: (r: { id: string }) => `remove:${r.id}`,
  shopping: (s: { name: string }) => `shopping:${s.name}`,
};

// 廚房裡已經沒有的（剛被家人移除）不列出來，免得整批套用失敗
export function pruneProposal(p: PantryProposal, items: readonly PantryItem[]): PantryProposal {
  const active = new Set(items.map((i) => i.id));
  return {
    add: p.add,
    update: p.update.filter((u) => active.has(u.id)),
    remove: p.remove.filter((r) => active.has(r.id)),
    shopping: p.shopping,
  };
}

const fieldsOf = ({ id: _, ...fields }: PantryUpdate) => fields;
export const hasChange = (u: PantryUpdate): boolean => Object.keys(fieldsOf(u)).length > 0;

// 一列修改現在的樣子：原本的食材套上要改的欄位
export function effective(item: PantryItem, u: PantryUpdate) {
  return {
    zone: u.zone ?? (item.zone as StorageZone),
    want_to_use_soon: u.want_to_use_soon ?? item.want_to_use_soon,
    running_low: u.running_low ?? item.running_low,
    expires_at: u.expires_at === undefined ? item.expires_at : u.expires_at,
  };
}

// 使用者改了一列修改：只留和原本不一樣的欄位。「又買了」的列一直帶著快用完了的值
export function editUpdate(item: PantryItem, u: PantryUpdate, patch: Partial<ReturnType<typeof effective>>): PantryUpdate {
  const next = { ...effective(item, u), ...patch };
  const out: PantryUpdate = u.restock ? { id: u.id, restock: true } : { id: u.id };
  if (next.zone !== item.zone) out.zone = next.zone;
  if (next.want_to_use_soon !== item.want_to_use_soon) out.want_to_use_soon = next.want_to_use_soon;
  if (u.restock || next.running_low !== item.running_low) out.running_low = next.running_low;
  if (next.expires_at !== item.expires_at) out.expires_at = next.expires_at;
  return out;
}

export type AutoShopping = { key: string; name: string };

const asItem = (a: Pick<PantryAdd, 'ingredient_id' | 'name'>): ExistingItem => ({ ingredient_id: a.ingredient_id, raw_name: a.name });

// 標了快用完了的列，資料庫會自動加進購物清單。清單上已經有、或整理卡的購物清單已經勾了同一樣的不另外列。
// key 是來源那一列
export function autoShopping(
  p: PantryProposal,
  unchecked: ReadonlySet<string>,
  items: readonly PantryItem[],
  shopping: readonly ShoppingItem[],
): AutoShopping[] {
  const wanted: ExistingItem[] = [...shopping, ...p.shopping.filter((s) => !unchecked.has(rowKey.shopping(s))).map(asItem)];
  const out: AutoShopping[] = [];
  const push = (key: string, item: ExistingItem, name: string) => {
    if (wanted.some((w) => sameItem(w, item))) return;
    wanted.push(item);
    out.push({ key, name });
  };
  for (const u of p.update) {
    const item = items.find((i) => i.id === u.id);
    if (!item || u.running_low !== true || item.running_low || unchecked.has(rowKey.update(u))) continue;
    push(rowKey.update(u), item, displayName(item));
  }
  for (const a of p.add) {
    if (!a.running_low || unchecked.has(rowKey.add(a))) continue;
    push(rowKey.add(a), asItem(a), itemName(a));
  }
  return out;
}

// 取消自動那一列＝來源那一列不標快用完了；來源只有這一件事時，整列取消勾選
export function dropAuto(p: PantryProposal, unchecked: ReadonlySet<string>, key: string): { proposal: PantryProposal; unchecked: Set<string> } {
  const next = new Set(unchecked);
  const update = p.update.map((u) => {
    if (rowKey.update(u) !== key) return u;
    if (u.restock) return { ...u, running_low: false };
    if (Object.keys(fieldsOf(u)).length === 1) {
      next.add(key);
      return u;
    }
    const { running_low: _, ...rest } = u;
    return rest;
  });
  const add = p.add.map((a) => (rowKey.add(a) === key ? { ...a, running_low: false } : a));
  return { proposal: { ...p, add, update }, unchecked: next };
}

// 有對到字典就用字典的名稱（和新增食材頁一樣）
export function itemName(x: { name: string; ingredient_id: string | null }): string {
  return getIngredient(x.ingredient_id)?.name['zh-TW'] ?? x.name;
}

export const addZone = (a: PantryAdd, lastZones: Record<string, StorageZone>): StorageZone => zoneOf(a, undefined, lastZones);

export type CardCounts = { adds: number; updates: number; removes: number; shopping: number };

// 勾著、而且真的有事要做的列 → apply_pantry_changes 的內容，和整理卡上各組幾樣。
// idFor：同一列重按時用同一個 id，重送不會多一筆
export function toChanges(
  p: PantryProposal,
  unchecked: ReadonlySet<string>,
  items: readonly PantryItem[],
  lastZones: Record<string, StorageZone>,
  idFor: (key: string) => string,
): { changes: Required<PantryChanges>; counts: CardCounts } {
  const on = (key: string) => !unchecked.has(key);
  const updates = p.update.filter((u) => on(rowKey.update(u)) && hasChange(u));
  const changes: Required<PantryChanges> = {
    add: p.add.filter((a) => on(rowKey.add(a))).map((a) => ({
      id: idFor(rowKey.add(a)),
      raw_name: itemName(a),
      ingredient_id: a.ingredient_id,
      zone: addZone(a, lastZones),
      want_to_use_soon: a.want_to_use_soon,
      running_low: a.running_low,
      expires_at: a.expires_at,
    })),
    update: [],
    remove: p.remove.filter((r) => on(rowKey.remove(r))).map((r) => r.id),
    shopping: p.shopping.filter((s) => on(rowKey.shopping(s))).map((s) => ({
      id: idFor(rowKey.shopping(s)),
      raw_name: itemName(s),
      ingredient_id: s.ingredient_id,
      note: s.note,
    })),
  };
  const counts = { adds: changes.add.length, updates: updates.length, removes: changes.remove.length, shopping: changes.shopping.length };
  for (const { restock, ...u } of updates) {
    const item = restock ? items.find((i) => i.id === u.id) : undefined;
    if (!item?.ingredient_id) {
      // 自訂名稱的食材再加入會多一筆，只能用修改（加入日期不會更新）
      changes.update.push(u);
      continue;
    }
    // 又買回來：走新增，資料庫更新加入日期與快用完了。其他欄位新增不會改已經有的那一筆，另外用修改（先套用）
    const { running_low = false, ...rest } = u;
    changes.add.push({ id: idFor(rowKey.update(u)), raw_name: item.raw_name, ingredient_id: item.ingredient_id, zone: rest.zone ?? (item.zone as StorageZone), running_low });
    if (Object.keys(rest).length > 1) changes.update.push(rest);
  }
  return { changes, counts };
}

export const changeCount = (c: CardCounts): number => c.adds + c.updates + c.removes + c.shopping;
