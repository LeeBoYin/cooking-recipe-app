// 食材清單的狀態小圖示、排序與篩選（02 C、17〈廚房清單〉〈食材的篩選〉）
import { expiryLevel, type TrackProps } from '@zhusha/core';
import type { PantryItem } from '../../data/pantry.ts';

export type ItemStatus = 'expired' | 'soon' | 'useSoon' | 'runningLow';

// 依重要性排好：已過期 → 快到期 → 想先用掉 → 快用完了。已過期和快到期不會同時有
export function statusesOf(item: PantryItem, today: string): ItemStatus[] {
  const level = expiryLevel(item.expires_at, item.expiry_set_on, today);
  const out: ItemStatus[] = [];
  if (level) out.push(level === 'expired' ? 'expired' : 'soon');
  if (item.want_to_use_soon) out.push('useSoon');
  if (item.running_low) out.push('runningLow');
  return out;
}

// 沒有狀態的排在所有狀態後面
const STATUS_ORDER: ItemStatus[] = ['expired', 'soon', 'useSoon', 'runningLow'];

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

// 清單裡一個分區的順序：最重要的狀態在前；同一個狀態期限早的在前，沒有期限的在後；
// 其餘新加入的在前。不看 updated_at，編輯過不換位置
export function sortItems(items: PantryItem[], today: string): PantryItem[] {
  return items
    .map((item) => {
      const status = statusesOf(item, today)[0];
      const rank = status ? STATUS_ORDER.indexOf(status) : STATUS_ORDER.length;
      // 沒有狀態的不看期限；'~' 排在所有日期後面
      return { item, rank, due: (status && item.expires_at) || '~' };
    })
    .sort(
      (a, b) =>
        a.rank - b.rank ||
        compare(a.due, b.due) ||
        compare(b.item.added_on, a.item.added_on) ||
        compare(b.item.created_at, a.item.created_at) ||
        compare(b.item.id, a.item.id),
    )
    .map(({ item }) => item);
}

export type PantryFilter = TrackProps<'pantry.filter'>['filter'];

export const PANTRY_FILTERS: PantryFilter[] = ['expiring', 'running_low', 'use_soon'];

const MATCHES: Record<PantryFilter, ItemStatus[]> = {
  expiring: ['expired', 'soon'],
  running_low: ['runningLow'],
  use_soon: ['useSoon'],
};

export function parseFilter(value: string | null): PantryFilter | null {
  return PANTRY_FILTERS.find((f) => f === value) ?? null;
}

// 符合篩選的食材。只挑不排，順序交給 sortItems
export function filterItems(items: PantryItem[], filter: PantryFilter, today: string): PantryItem[] {
  return items.filter((item) => statusesOf(item, today).some((s) => MATCHES[filter].includes(s)));
}
