// 食材字典的一致性檢查。資料庫匯入時也會再檢查一次參照。
import { findSharedTerms } from '@zhusha/core';
import { describe, expect, it } from 'vitest';
import { INGREDIENT_CATEGORIES, ingredients } from './index.ts';

const DICT_ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;

describe('食材', () => {
  const ids = new Set(ingredients.map((i) => i.id));

  it('ID 與歸類是英文小寫加連字號，ID 不重複', () => {
    expect(ids.size).toBe(ingredients.length);
    for (const i of ingredients) {
      expect(i.id).toMatch(DICT_ID);
      expect(i.family, i.id).toMatch(DICT_ID);
    }
  });

  it('名稱與別名不是空的', () => {
    for (const i of ingredients) for (const term of [i.name, ...i.aliases]) expect(term.trim(), i.id).not.toBe('');
  });

  it('同一個名稱或別名不會出現在兩種食材', () => {
    expect(findSharedTerms(ingredients)).toEqual([]);
  });

  it('淘汰的項目指向存在的替代', () => {
    for (const i of ingredients) if (i.replacedBy) expect(ids).toContain(i.replacedBy);
  });

  it('分類在清單裡', () => {
    for (const i of ingredients) expect(INGREDIENT_CATEGORIES, i.id).toContain(i.category);
  });

  it('當季月份在 1–12', () => {
    for (const i of ingredients) for (const m of i.seasonMonths ?? []) expect(m >= 1 && m <= 12, i.id).toBe(true);
  });
});
