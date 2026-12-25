import { describe, expect, it } from 'vitest';
import type { AdminEngagement } from '../../data/admin.ts';
import { average, change, niceMax, ratio, recency, styles } from './engagement.ts';

const daily = Array.from({ length: 10 }, (_, i) => ({ day: `2026-12-${i + 10}`, dau: i, wau: i < 6 ? null : i, mau: null }));

describe('社群與參與', () => {
  it('和幾天前比；那天還沒有數字就不比', () => {
    expect(change(daily, 'dau', 7)).toBe(7);
    expect(change(daily, 'wau', 3)).toBe(3);
    expect(change(daily, 'wau', 7)).toBeNull();
    expect(change(daily, 'mau', 1)).toBeNull();
    expect(change(daily, 'dau', 30)).toBeNull();
    expect(change([], 'dau', 7)).toBeNull();
  });

  it('沒有人的時候不會除以 0', () => {
    expect(ratio(0, 0)).toBe(0);
    expect(ratio(3, 4)).toBe(0.75);
    expect(average(3, 0)).toBeNull();
    expect(average(10, 3)).toBe(3.3);
  });

  it('直軸的上限是好讀的整數', () => {
    expect([0, 1, 2, 3, 7, 10, 11, 21, 60, 100, 130].map(niceMax)).toEqual([1, 1, 2, 3, 8, 10, 20, 30, 60, 100, 200]);
  });

  it('分段加起來就是全部的人', () => {
    const e = { users: 20, active: { today: 3, week: 8, month: 12, sharers: 5, responders: 4 } } as AdminEngagement;
    expect(recency(e).map((s) => s.n)).toEqual([3, 5, 4, 8]);
    expect(styles(e).map((s) => s.n)).toEqual([5, 4, 3]);
  });
});
