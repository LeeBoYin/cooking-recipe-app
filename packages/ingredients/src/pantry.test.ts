import { describe, expect, it } from 'vitest';
import { regionProfiles, searchIngredients } from './index.ts';

describe('地區季節', () => {
  it('每個月份剛好屬於一個季節', () => {
    for (const r of regionProfiles) {
      const months = r.seasons.flatMap((s) => s.months).sort((a, b) => a - b);
      expect(months).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    }
  });
});

describe('searchIngredients', () => {
  it('用名稱與別名找，完全相同的排最前面', () => {
    expect(searchIngredients('醬油')[0]?.id).toBe('soy-sauce');
    expect(searchIngredients('生抽')[0]?.id).toBe('soy-sauce');
  });
  it('空字串回傳空', () => {
    expect(searchIngredients('  ')).toEqual([]);
  });
  it('找不到回傳空', () => {
    expect(searchIngredients('不存在的東西')).toEqual([]);
  });
});
