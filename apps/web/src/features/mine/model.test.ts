import { describe, expect, it } from 'vitest';
import type { MyDish, VersionHistoryEntry } from '../../data/cooks.ts';
import { cookOrdinal, dayLabel, draftExpiryDay, dishSubtitle, dishSummary, findGroupByVersion, oneLiner, pickFeatured, groupByMonth, monthLabel } from './model.ts';

const now = new Date(2026, 11, 2);
const dish = (over: Partial<MyDish> = {}): MyDish => ({
  group_key: 'g', dish_id: null, dish_name: null, cover_cook_id: 'c', cover_photo_id: null, cover_thumb_path: null,
  last_cook_id: 'c', last_cooked_on: '2026-11-20', last_title: '紅燒肉', first_cooked_on: '2026-11-01', cook_count: 3,
  versions: [{ version_id: 'v1', label: null, name: '紅燒肉', starred: false, cook_count: 3, branched: false }], ...over,
});
const entry = (id: string, over: Partial<VersionHistoryEntry> = {}): VersionHistoryEntry => ({
  cook_id: id, title: '紅燒肉', subtitle: null, body: null, cooked_on: '2026-12-01', distance: null, visibility: 'friends', published_at: '',
  edited_at: null, is_starred: false, photo_count: 1, cover_photo_id: null, cover_thumb_path: null, cover_feed_path: null,
  sources: [], diff: null, ...over,
});

describe('dayLabel', () => {
  it('今年只寫月日，不是今年加年份', () => {
    expect(dayLabel('2026-11-20', now)).toBe('11 月 20 日');
    expect(dayLabel('2025-01-09', now)).toBe('2025 年 1 月 9 日');
  });
  it('今天、昨天、前天', () => {
    expect(dayLabel('2026-12-02', now)).toBe('今天');
    expect(dayLabel('2026-12-01', now)).toBe('昨天');
    expect(dayLabel('2026-11-30', now)).toBe('前天');
    expect(dayLabel('2026-11-29', now)).toBe('11 月 29 日');
  });
  it('跨年的昨天', () => expect(dayLabel('2025-12-31', new Date(2026, 0, 1))).toBe('昨天'));
});

describe('dishSubtitle', () => {
  const on = (last_cooked_on: string, cook_count = 3) => dish({ last_cooked_on, cook_count });
  it('今年寫月日', () => expect(dishSubtitle(dish(), now)).toBe('3 次・最近 11 月 20 日'));
  it('只做過一次不寫「最近」', () => {
    expect(dishSubtitle(on('2026-11-20', 1), now)).toBe('1 次・11 月 20 日');
    expect(dishSubtitle(on('2026-12-01', 1), now)).toBe('1 次・昨天');
    expect(dishSubtitle(on('2025-01-09', 1), now)).toBe('1 次・2025.1.9');
    expect(dishSummary(on('2026-11-20', 1), now)).toBe('做過 1 次・11 月 20 日');
    expect(dishSummary(on('2026-12-01', 1), now)).toBe('做過 1 次・昨天');
  });
  it('今天、昨天、前天', () => {
    expect(dishSubtitle(on('2026-12-02'), now)).toBe('3 次・最近一次是今天');
    expect(dishSubtitle(on('2026-12-01'), now)).toBe('3 次・最近一次是昨天');
    expect(dishSubtitle(on('2026-11-30'), now)).toBe('3 次・最近一次是前天');
  });
  it('往年寫 yyyy.m.d 不補零；跨年的昨天還是昨天', () => {
    expect(dishSubtitle(on('2025-01-09'), now)).toBe('3 次・最近 2025.1.9');
    expect(dishSubtitle(on('2025-12-31'), new Date(2026, 0, 1))).toBe('3 次・最近一次是昨天');
  });
  it('成長紀錄最上面寫完整的一行', () => {
    expect(dishSummary(dish(), now)).toBe('做過 3 次・最近一次是 11 月 20 日');
    expect(dishSummary(on('2026-12-01'), now)).toBe('做過 3 次・最近一次是昨天');
  });
});

describe('成長紀錄', () => {
  const history = [entry('c3'), entry('c2', { is_starred: true }), entry('c1')];
  it('標星的當主角，沒有星用最近一次', () => {
    expect(pickFeatured(history)?.cook_id).toBe('c2');
    expect(pickFeatured([entry('x'), entry('y')])?.cook_id).toBe('x');
    expect(pickFeatured([])).toBeNull();
  });
  it('第幾次做', () => {
    expect(cookOrdinal(history, 'c1')).toBe(1);
    expect(cookOrdinal(history, 'c3')).toBe(3);
    expect(cookOrdinal(history, 'zz')).toBeNull();
  });
  it('一句話取第一行有字的，沒寫用菜名', () => {
    expect(oneLiner({ title: '紅燒肉', body: '\n  糖減半\n第二行' })).toBe('糖減半');
    expect(oneLiner({ title: '紅燒肉', body: null })).toBe('紅燒肉');
    expect(oneLiner({ title: '紅燒肉', body: '- 糖減半\n- 加蛋' })).toBe('糖減半');
    expect(oneLiner({ title: '紅燒肉', body: '1. 炒糖色' })).toBe('炒糖色');
  });
  it('用版本找到同一道菜', () => {
    expect(findGroupByVersion([dish()], 'v1')?.group_key).toBe('g');
    expect(findGroupByVersion([dish()], 'nope')).toBeNull();
  });
});

describe('monthLabel', () => {
  it('今年只寫月份', () => expect(monthLabel('2026-03-01', new Date(2026, 11, 13))).toBe('3 月'));
  it('往年加年份', () => expect(monthLabel('2025-11-01', new Date(2026, 11, 13))).toBe('2025 年 11 月'));
});

describe('groupByMonth', () => {
  it('同月併成一段，順序不變', () => {
    const days = ['2026-12-03', '2026-12-01', '2026-11-30', '2025-12-31'];
    expect(groupByMonth(days, (d) => d).map((g) => [g.month, g.items.length])).toEqual([
      ['2026-12', 2],
      ['2026-11', 1],
      ['2025-12', 1],
    ]);
  });
});

describe('draftExpiryDay', () => {
  // 上線很久了：只看最後修改加 30 天
  const expiry = { retentionDays: 30, notBefore: new Date(2026, 0, 1).toISOString() };
  const at = new Date(2026, 11, 23, 12);
  const daysAgo = (n: number) => new Date(at.getTime() - n * 86_400_000).toISOString();

  it('剩 14 天以內才寫出日期', () => {
    expect(draftExpiryDay(daysAgo(15), expiry, at)).toBeNull();
    expect(draftExpiryDay(daysAgo(16), expiry, at)).toBe('1 月 6 日');
    expect(draftExpiryDay(daysAgo(29), expiry, at)).toBe('12 月 24 日');
  });

  it('功能剛上線：不早於開始刪的時間', () => {
    const launch = { retentionDays: 30, notBefore: new Date(2027, 0, 6, 12).toISOString() };
    expect(draftExpiryDay(daysAgo(200), launch, at)).toBe('1 月 6 日');
  });
});
