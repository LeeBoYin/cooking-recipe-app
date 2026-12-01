// 字典資料的一致性檢查。資料庫匯入時也會再檢查一次參照。
import { describe, expect, it } from 'vitest';
import { FLAVOR_TAGS, INGREDIENT_CATEGORIES, INGREDIENT_TRAITS, STORAGE_ZONES, ingredients } from './index.ts';

const DICT_ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;

describe('食材', () => {
  it('ID 是英文小寫加連字號，而且不重複', () => {
    for (const item of ingredients) expect(item.id).toMatch(DICT_ID);
    expect(new Set(ingredients.map((i) => i.id)).size).toBe(ingredients.length);
  });

  it('都有繁中名稱', () => {
    for (const item of ingredients) expect(item.name['zh-TW'].trim()).not.toBe('');
  });

  it('淘汰的項目指向存在的替代', () => {
    const ids = new Set(ingredients.map((i) => i.id));
    for (const item of ingredients) if (item.replacedBy) expect(ids).toContain(item.replacedBy);
  });

  it('列舉值都在清單裡', () => {
    for (const i of ingredients) {
      expect(INGREDIENT_CATEGORIES).toContain(i.category);
      expect(STORAGE_ZONES).toContain(i.defaultStorage);
      for (const t of i.traits) expect(INGREDIENT_TRAITS).toContain(t);
      for (const f of i.flavorTags ?? []) expect(FLAVOR_TAGS).toContain(f);
    }
  });

  it('飲食特性彼此一致（例：豬肉一定也是肉、也是動物來源）', () => {
    for (const i of ingredients) {
      const t = new Set(i.traits);
      const label = `${i.id}: ${i.traits.join(',')}`;
      if (['pork', 'beef', 'lamb', 'poultry'].some((x) => t.has(x as never))) expect(t.has('meat'), label).toBe(true);
      if (t.has('shellfish')) expect(t.has('seafood'), label).toBe(true);
      if (['meat', 'seafood', 'egg', 'dairy', 'honey'].some((x) => t.has(x as never))) expect(t.has('animal'), label).toBe(true);
    }
  });

  it('當季月份在 1–12', () => {
    for (const i of ingredients)
      for (const months of Object.values(i.seasonMonths ?? {}))
        for (const m of months ?? []) expect(m >= 1 && m <= 12, i.id).toBe(true);
  });
});
