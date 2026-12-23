import { describe, expect, it } from 'vitest';
import '../../i18n/admin.ts';
import type { DishOption, UnmatchedDish } from '../../data/admin.ts';
import { searchDishes, unmatchedText } from './dictionary.ts';

const dish = (id: string, name: string, ...aliases: string[]): DishOption => ({ id, name, terms: [name, ...aliases] });
const DISHES = [dish('beef-curry-rice', '牛肉咖哩飯'), dish('curry-rice', '咖哩飯', 'curryrice'), dish('lu-rou-fan', '滷肉飯', '魯肉飯')];

describe('searchDishes', () => {
  it('完全相同的在前，名稱和別名都找得到', () => {
    expect(searchDishes(DISHES, '咖哩飯').map((d) => d.id)).toEqual(['curry-rice', 'beef-curry-rice']);
    expect(searchDishes(DISHES, '魯肉').map((d) => d.id)).toEqual(['lu-rou-fan']);
    expect(searchDishes(DISHES, 'Curry Rice').map((d) => d.id)).toEqual(['curry-rice']);
  });
  it('沒有輸入、找不到都是空的；有上限', () => {
    expect(searchDishes(DISHES, ' ')).toEqual([]);
    expect(searchDishes(DISHES, '披薩')).toEqual([]);
    expect(searchDishes(DISHES, '飯', 1)).toHaveLength(1);
  });
});

describe('unmatchedText', () => {
  const row = (name: string, review_status: UnmatchedDish['review_status']): UnmatchedDish => ({
    name_key: name, name, review_status, last_seen_at: '2026-12-01T00:00:00Z',
  });
  it('一行一個菜名，不收的不放', () => {
    const lines = unmatchedText([row('清冰箱鍋', 'new'), row('晚餐', 'skip'), row('怪怪湯', 'seen')]).split('\n');
    expect(lines.slice(1)).toEqual(['- 清冰箱鍋', '- 怪怪湯']);
  });
  it('沒有要收的是空字串', () => {
    expect(unmatchedText([row('晚餐', 'skip')])).toBe('');
  });
});
