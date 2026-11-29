import { describe, expect, it } from 'vitest';
import type { PantryItem } from '../../data/pantry.ts';
import { filterItems, parseFilter, sortItems, statusesOf } from './status.ts';

const today = '2026-02-10';
const row = (id: string, p: Partial<PantryItem> = {}) =>
  ({
    id,
    expires_at: null,
    expiry_set_on: null,
    want_to_use_soon: false,
    running_low: false,
    added_on: '2026-02-01',
    created_at: '2026-02-01T00:00:00+00:00',
    updated_at: '2026-02-01T00:00:00+00:00',
    ...p,
  }) as PantryItem;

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

const ids = (list: PantryItem[]) => list.map((i) => i.id);

describe('sortItems', () => {
  const sorted = (items: PantryItem[]) => ids(sortItems(items, today));
  const due = (id: string, expires_at: string, p: Partial<PantryItem> = {}) =>
    row(id, { expires_at, expiry_set_on: '2026-02-01', ...p });

  it('依最重要的狀態排，沒有狀態的在最後', () => {
    const items = [
      row('none', { added_on: '2026-02-10' }),
      row('low', { running_low: true }),
      row('use', { want_to_use_soon: true, running_low: true }),
      soon,
      expired,
    ];
    expect(sorted(items)).toEqual(['expired', 'soon', 'use', 'low', 'none']);
  });

  it('同一個狀態裡期限早的在前，沒有期限的在後', () => {
    const items = [
      row('use-none', { want_to_use_soon: true, added_on: '2026-02-10' }),
      due('use-far', '2026-12-01', { want_to_use_soon: true }),
      due('use-near', '2026-11-01', { want_to_use_soon: true }),
      due('expired-new', '2026-02-09'),
      due('expired-old', '2026-02-05'),
      due('soon-late', '2026-02-11'),
      due('soon-early', '2026-02-10'),
    ];
    expect(sorted(items)).toEqual([
      'expired-old', 'expired-new', 'soon-early', 'soon-late', 'use-near', 'use-far', 'use-none',
    ]);
  });

  it('沒有狀態的不看期限，照加入日期、建立時間排，新的在前', () => {
    const items = [
      row('old-day', { added_on: '2026-01-30', created_at: '2026-02-05T00:00:00+00:00' }),
      row('early', { created_at: '2026-02-01T08:00:00+00:00' }),
      row('late', { created_at: '2026-02-01T08:00:00.5+00:00' }),
      due('far', '2026-12-01', { added_on: '2026-01-29' }),
    ];
    expect(sorted(items)).toEqual(['late', 'early', 'old-day', 'far']);
  });

  it('同一個狀態、期限也相同時，照加入的時間排', () => {
    const items = [
      due('first', '2026-02-11', { added_on: '2026-02-01' }),
      due('second', '2026-02-11', { added_on: '2026-02-02' }),
    ];
    expect(sorted(items)).toEqual(['second', 'first']);
  });

  it('同一天、同一時間加的順序固定，和傳進來的順序無關', () => {
    const items = [row('a'), row('c'), row('b')];
    expect(sorted(items)).toEqual(['c', 'b', 'a']);
    expect(sorted([...items].reverse())).toEqual(['c', 'b', 'a']);
  });

  it('編輯過不換位置', () => {
    const items = [row('a'), row('b'), row('c')];
    const edited = items.map((i) => (i.id === 'a' ? { ...i, updated_at: '2026-02-10T12:00:00+00:00', note: '改過' } : i));
    expect(sorted(edited)).toEqual(sorted(items));
  });
});

describe('filterItems', () => {
  const items = [soon, later, expired, all];

  it('快到期含已過期，篩完再排時已過期的在前面', () => {
    expect(ids(sortItems(filterItems(items, 'expiring', today), today))).toEqual(['expired', 'all', 'soon']);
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
