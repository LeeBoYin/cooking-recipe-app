import { describe, expect, it } from 'vitest';
import type { PantryItem } from '../../data/pantry.ts';
import { filterItems, parseFilter, statusesOf } from './status.ts';

const today = '2026-02-10';
const row = (id: string, p: Partial<PantryItem> = {}) =>
  ({ id, expires_at: null, expiry_set_on: null, want_to_use_soon: false, running_low: false, ...p }) as PantryItem;

const expired = row('expired', { expires_at: '2026-02-09', expiry_set_on: '2026-02-01' });
const soon = row('soon', { expires_at: '2026-02-11', expiry_set_on: '2026-02-04' });
const later = row('later', { expires_at: '2026-12-01', expiry_set_on: '2026-02-01' });
const all = row('all', { expires_at: '2026-02-10', expiry_set_on: '2026-02-01', want_to_use_soon: true, running_low: true });

describe('statusesOf', () => {
  it('依重要性排序，最多三個', () => {
    expect(statusesOf(all, today)).toEqual(['soon', 'useSoon', 'runningLow']);
    expect(statusesOf({ ...all, expires_at: '2026-02-09' }, today)).toEqual(['expired', 'useSoon', 'runningLow']);
  });

  it('期限還很久就沒有圖示', () => {
    expect(statusesOf(later, today)).toEqual([]);
  });
});

describe('filterItems', () => {
  const items = [soon, later, expired, all];
  const ids = (list: PantryItem[]) => list.map((i) => i.id);

  it('快到期含已過期，已過期的排前面', () => {
    expect(ids(filterItems(items, 'expiring', today))).toEqual(['expired', 'soon', 'all']);
  });

  it('快用完了、想先用掉', () => {
    expect(ids(filterItems(items, 'running_low', today))).toEqual(['all']);
    expect(ids(filterItems(items, 'use_soon', today))).toEqual(['all']);
  });

  it('網址上亂打的值當成沒有篩選', () => {
    expect(parseFilter('expiring')).toBe('expiring');
    expect(parseFilter('nope')).toBeNull();
    expect(parseFilter(null)).toBeNull();
  });
});
