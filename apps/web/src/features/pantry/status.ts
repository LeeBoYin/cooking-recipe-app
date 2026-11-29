// 食材清單的狀態小圖示與篩選（02 C、17〈廚房清單〉〈食材的篩選〉）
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

// 符合篩選的食材。「快到期」把已過期的排前面，其他照原本的順序
export function filterItems(items: PantryItem[], filter: PantryFilter, today: string): PantryItem[] {
  const matched = items
    .map((item) => ({ item, statuses: statusesOf(item, today) }))
    .filter(({ statuses }) => statuses.some((s) => MATCHES[filter].includes(s)));
  if (filter === 'expiring') {
    matched.sort((a, b) => Number(b.statuses[0] === 'expired') - Number(a.statuses[0] === 'expired'));
  }
  return matched.map(({ item }) => item);
}
