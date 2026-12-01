// 基礎菜色的一致性檢查。資料庫匯入時也會再檢查一次參照（private.import_dictionaries）。
import { equipmentTypes, techniques } from '@zhusha/equipment';
import { ingredients } from '@zhusha/ingredients';
import { describe, expect, it } from 'vitest';
import { baseDishes } from './index.ts';

const DICT_ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const ids = (items: { id: string }[]) => new Set(items.map((i) => i.id));

describe('基礎菜色', () => {
  const ingredientIds = ids(ingredients);
  const techniqueIds = ids(techniques);
  const equipmentIds = ids(equipmentTypes);

  it('ID 不重複、格式正確、有繁中名稱', () => {
    expect(ids(baseDishes).size).toBe(baseDishes.length);
    for (const d of baseDishes) {
      expect(d.id).toMatch(DICT_ID);
      expect(d.name['zh-TW'].trim()).not.toBe('');
    }
  });

  it('食材、手法、廚具都存在', () => {
    for (const d of baseDishes) {
      expect(d.ingredientIds.length, d.id).toBeGreaterThan(0);
      for (const i of d.ingredientIds) expect(ingredientIds, `${d.id} → ${i}`).toContain(i);
      expect(d.techniques.length, d.id).toBeGreaterThan(0);
      for (const t of d.techniques) expect(techniqueIds, `${d.id} → ${t}`).toContain(t);
      for (const e of d.equipmentTypeIds) expect(equipmentIds, `${d.id} → ${e}`).toContain(e);
    }
  });

  it('難易度五個面向都在 1–5', () => {
    for (const d of baseDishes) {
      for (const v of Object.values(d.difficulty)) {
        expect(Number.isInteger(v), d.id).toBe(true);
        expect(v).toBeGreaterThanOrEqual(1);
        expect(v).toBeLessThanOrEqual(5);
      }
    }
  });
});
