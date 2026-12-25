// 台灣的日曆的一致性檢查。資料庫匯入時也會檢查參照與缺漏（private.import_calendar）；每月幾樣、字數只在這裡檢查。
import { ingredients } from '@zhusha/ingredients';
import { describe, expect, it } from 'vitest';
import { calendar, dishes, SOLAR_TERMS } from './index.ts';

const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1);
const FESTIVALS = [
  '春節', '元宵', '頭牙', '端午', '七夕', '中元', '中秋', '重陽', '臘八', '尾牙', '除夕', '母親節', '父親節',
];

describe('節氣與節日', () => {
  const activeDishes = new Set(dishes.filter((d) => !d.deprecated).map((d) => d.id));

  it('ID 是英文小寫加連字號，而且不重複', () => {
    expect(new Set(calendar.holidays.map((h) => h.id)).size).toBe(calendar.holidays.length);
    for (const h of calendar.holidays) expect(h.id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
  });

  it('24 節氣各一筆，名稱就是節氣', () => {
    const terms = calendar.holidays.flatMap((h) => (h.date.type === 'solar_term' ? [h.date.term] : []));
    expect([...terms].sort()).toEqual([...SOLAR_TERMS].sort());
    for (const h of calendar.holidays) if (h.date.type === 'solar_term') expect(h.name).toBe(h.date.term);
  });

  it('節日齊全（清明、冬至算在節氣裡）', () => {
    const names = calendar.holidays.filter((h) => h.date.type !== 'solar_term').map((h) => h.name);
    expect(names.sort()).toEqual([...FESTIVALS].sort());
  });

  it('有說明，應景菜都在字典裡、沒有淘汰', () => {
    for (const h of calendar.holidays) {
      expect(h.summary.trim(), h.id).not.toBe('');
      expect(h.summary.length, h.id).toBeLessThanOrEqual(120);
      for (const id of h.dishIds) expect(activeDishes.has(id), `${h.id} → ${id}`).toBe(true);
    }
  });
});

describe('問候語', () => {
  it('一個月一句，40 個字以內', () => {
    expect(calendar.greetings).toHaveLength(12);
    expect(new Set(calendar.greetings).size).toBe(12);
    for (const g of calendar.greetings) {
      expect(g.trim()).not.toBe('');
      expect(g.length, g).toBeLessThanOrEqual(40);
    }
  });
});

describe('當季食材', () => {
  const activeIngredients = new Set(ingredients.filter((i) => !i.deprecated).map((i) => i.id));

  it('每個月 8～12 樣', () => {
    for (const m of MONTHS) {
      const count = calendar.items.filter((i) => i.months.includes(m)).length;
      expect(count, `${m} 月`).toBeGreaterThanOrEqual(8);
      expect(count, `${m} 月`).toBeLessThanOrEqual(12);
    }
  });

  it('以能料理的食材為主：水果每個月最多 3 樣', () => {
    for (const m of MONTHS) {
      const fruits = calendar.items.filter((i) => i.group === 'fruit' && i.months.includes(m)).length;
      expect(fruits, `${m} 月`).toBeLessThanOrEqual(3);
    }
  });

  it('月份在 1–12、不重複，同名的月份不重疊', () => {
    const seen = new Set<string>();
    for (const i of calendar.items) {
      expect(i.months.length, i.name).toBeGreaterThan(0);
      for (const m of i.months) {
        expect(MONTHS, i.name).toContain(m);
        expect(seen.has(`${i.name}-${m}`), `${i.name} ${m} 月`).toBe(false);
        seen.add(`${i.name}-${m}`);
      }
    }
  });

  it('一句好吃在哪，食材 ID 都在字典裡、沒有淘汰', () => {
    for (const i of calendar.items) {
      expect(i.note.trim(), i.name).not.toBe('');
      expect(i.note.length, i.name).toBeLessThanOrEqual(40);
      if (i.ingredientId) expect(activeIngredients.has(i.ingredientId), i.name).toBe(true);
    }
  });
});
