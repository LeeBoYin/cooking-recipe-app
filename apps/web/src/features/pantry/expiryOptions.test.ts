import { describe, expect, it } from 'vitest';
import { daysBetween, shortDate } from './dates.ts';
import { QUICK_EXPIRY } from './expiryOptions.ts';

const dates = (zone: keyof typeof QUICK_EXPIRY) => QUICK_EXPIRY[zone].map((q) => q.apply('2026-11-29'));

describe('期限的快捷按鈕', () => {
  it('依放哪裡給不同的選項', () => {
    expect(dates('fridge')).toEqual(['2026-12-02', '2026-12-06', '2026-12-13', '2026-12-29']);
    expect(dates('freezer')).toEqual(['2026-12-29', '2027-02-28', '2027-05-29']);
    expect(dates('seasoning')).toEqual(['2026-12-29', '2027-02-28', '2027-05-29', '2027-11-29']);
    expect(dates('pantry')).toEqual(dates('seasoning'));
  });
});

describe('日期顯示', () => {
  it('算剩幾天', () => {
    expect(daysBetween('2026-11-29', '2026-12-06')).toBe(7);
    expect(daysBetween('2026-11-29', '2026-11-29')).toBe(0);
    expect(daysBetween('2026-11-29', '2026-11-28')).toBe(-1);
  });
  it('跨年帶年份', () => {
    expect(shortDate('2026-12-06', '2026-11-29')).toBe('12/6');
    expect(shortDate('2027-01-03', '2026-11-29')).toBe('2027/1/3');
  });
});
