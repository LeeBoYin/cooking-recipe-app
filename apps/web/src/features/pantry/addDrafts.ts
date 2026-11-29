// 新增食材頁的食材卡：還沒送出的內容，和送出時要怎麼寫進資料庫。畫面上看到的就是會存進去的。
import { getIngredient, sameItem, type ExistingItem, type StorageZone } from '@zhusha/ingredients';
import type { PantryChanges, PantryItem } from '../../data/pantry.ts';
import type { LowChange } from './runningLow.ts';

export type Draft = {
  id: string;
  ingredient_id: string | null;
  name: string;
  zone: StorageZone | null; // null＝使用者沒選過，用預設
  want_to_use_soon: boolean;
  running_low: boolean;
  expires_at: string | null;
};

export const asItem = (d: Pick<Draft, 'ingredient_id' | 'name'>): ExistingItem => ({ ingredient_id: d.ingredient_id, raw_name: d.name });

// 一樣食材變成一張卡。廚房已經有的，卡片帶著現在的設定（只有「快用完了」取消：又買回來了）
export function newDraft(id: string, item: ExistingItem, existing?: PantryItem): Draft {
  return {
    id,
    ingredient_id: item.ingredient_id,
    name: getIngredient(item.ingredient_id)?.name['zh-TW'] ?? item.raw_name,
    zone: null,
    want_to_use_soon: existing?.want_to_use_soon ?? false,
    running_low: false,
    expires_at: existing?.expires_at ?? null,
  };
}

// 放哪裡：使用者選的 → 廚房裡現在那一筆 → 上次替同一種食材選的 → 字典預設 → 常溫
export function zoneOf(draft: Pick<Draft, 'zone' | 'ingredient_id'>, existing: PantryItem | undefined, lastZones: Record<string, StorageZone>): StorageZone {
  return (
    draft.zone ??
    (existing?.zone as StorageZone | undefined) ??
    (draft.ingredient_id ? lastZones[draft.ingredient_id] : undefined) ??
    getIngredient(draft.ingredient_id)?.defaultStorage ??
    'pantry'
  );
}

export const findExisting = (draft: Draft, pantry: readonly PantryItem[]): PantryItem | undefined =>
  pantry.find((p) => sameItem(p, asItem(draft)));

// 每張卡讓「快用完了」怎麼變，給「順便加到購物清單」用
export function draftLowChanges(drafts: readonly Draft[], pantry: readonly PantryItem[]): LowChange[] {
  return drafts.map((d) => {
    const existing = findExisting(d, pantry);
    const item = existing ?? { id: d.id, raw_name: d.name, ingredient_id: d.ingredient_id };
    return { id: item.id, raw_name: item.raw_name, ingredient_id: item.ingredient_id, was: existing?.running_low ?? false, now: d.running_low };
  });
}

// 送出的內容。已經有的食材，重新加入只會更新日期與「快用完了」，所以另外用修改寫入卡片上的設定；
// 自訂名稱重新加入會多一筆，所以只修改原本那一筆
export function draftChanges(drafts: readonly Draft[], pantry: readonly PantryItem[], lastZones: Record<string, StorageZone>): PantryChanges {
  const changes: PantryChanges = { add: [], update: [] };
  for (const d of drafts) {
    const existing = findExisting(d, pantry);
    const settings = {
      zone: zoneOf(d, existing, lastZones),
      want_to_use_soon: d.want_to_use_soon,
      running_low: d.running_low,
      expires_at: d.expires_at,
    };
    if (existing) changes.update.push({ id: existing.id, ...settings });
    if (!existing || existing.ingredient_id) {
      changes.add.push({ id: d.id, raw_name: d.name, ingredient_id: d.ingredient_id, ...settings });
    }
  }
  return changes;
}
