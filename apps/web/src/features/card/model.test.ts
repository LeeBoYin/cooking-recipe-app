import { describe, expect, it } from 'vitest';
import {
  cardBody,
  cookCardPlan,
  dateLine,
  footprintDishes,
  gridColumns,
  gridLayout,
  photoBoxes,
  rangeStart,
  timelineRows,
  wrapText,
  type CookLite,
} from './model.ts';

const cook = (id: string, version: string, on: string, title = version): CookLite => ({
  id,
  version_id: version,
  title,
  cooked_on: on,
  published_at: `${on}T12:00:00Z`,
});
const none = new Map<string, string>();

describe('rangeStart', () => {
  it('最近三個月是三個月前的同一天，短月份停在月底', () => {
    expect(rangeStart('recent', '2026-12-13')).toBe('2026-09-13');
    expect(rangeStart('recent', '2027-01-15')).toBe('2026-10-15');
    expect(rangeStart('recent', '2026-05-31')).toBe('2026-02-28');
    expect(rangeStart('year', '2026-05-31')).toBe('2026-01-01');
    expect(rangeStart('all', '2026-05-31')).toBeNull();
  });
});

describe('footprintDishes', () => {
  const cooks = [cook('a', 'v1', '2025-03-01'), cook('b', 'v1', '2026-04-01'), cook('c', 'v2', '2026-02-01')];

  it('一個版本一格，新的在前，代表照用範圍內最新一次', () => {
    expect(footprintDishes(cooks, none, 'all', '2026-12-13')).toEqual([
      { versionId: 'v1', cookId: 'b', title: 'v1', firstOn: '2025-03-01', lastOn: '2026-04-01' },
      { versionId: 'v2', cookId: 'c', title: 'v2', firstOn: '2026-02-01', lastOn: '2026-02-01' },
    ]);
  });
  it('有標星用標星那次；標星的不在範圍內就用範圍內最新的', () => {
    const starred = new Map([['v1', 'a']]);
    expect(footprintDishes(cooks, starred, 'all', '2026-12-13')[0]?.cookId).toBe('a');
    expect(footprintDishes(cooks, starred, 'year', '2026-12-13')[0]?.cookId).toBe('b');
  });
  it('最多 36 道，留最近的', () => {
    const many = Array.from({ length: 40 }, (_, i) => cook(`c${i}`, `v${i}`, `2026-01-${String((i % 28) + 1).padStart(2, '0')}`));
    const dishes = footprintDishes(many, none, 'all', '2026-12-13');
    expect(dishes).toHaveLength(36);
    expect(dishes[0]?.lastOn).toBe('2026-01-28');
  });
});

describe('dateLine', () => {
  const cooks = [cook('a', 'v1', '2026-11-20'), cook('b', 'v2', '2026-11-03')];
  it('全部寫第一筆的日期', () => {
    expect(dateLine('all', cooks, '2026-12-13')).toEqual({ kind: 'since', year: 2026, month: 11, day: 3 });
    expect(dateLine('all', [], '2026-12-13')).toBeNull();
  });
  it('最近三個月寫起訖月份', () => {
    expect(dateLine('recent', cooks, '2027-01-13')).toEqual({ kind: 'months', fromYear: 2026, fromMonth: 10, toYear: 2027, toMonth: 1 });
  });
});

describe('版面', () => {
  it('欄數依道數', () => {
    expect([1, 4, 5, 9, 10, 16, 17, 25, 26, 36].map(gridColumns)).toEqual([2, 2, 3, 3, 4, 4, 5, 5, 6, 6]);
  });
  it('格子放得進區域，9 道以內留菜名', () => {
    const area = { x: 64, y: 280, width: 952, height: 910 };
    for (const n of [1, 3, 7, 9, 10, 20, 36]) {
      const { cell, nameHeight, cells } = gridLayout(n, area);
      expect(nameHeight > 0).toBe(n <= 9);
      for (const c of cells) {
        expect(c.x).toBeGreaterThanOrEqual(area.x);
        expect(c.x + cell).toBeLessThanOrEqual(area.x + area.width);
        expect(c.y + cell + nameHeight).toBeLessThanOrEqual(area.y + area.height);
      }
    }
  });
  it('時間版面照第一次做的月份分列，一列最多 6 道、最多 12 個月', () => {
    const cooks = Array.from({ length: 8 }, (_, i) => cook(`a${i}`, `v${i}`, `2026-03-0${i + 1}`));
    for (let m = 1; m <= 12; m += 1) cooks.push(cook(`b${m}`, `w${m}`, `2025-${String(m).padStart(2, '0')}-01`));
    const rows = timelineRows(footprintDishes(cooks, none, 'all', '2026-12-13'));
    expect(rows).toHaveLength(12);
    expect(rows[0]).toMatchObject({ year: 2026, month: 3 });
    expect(rows[0]?.dishes).toHaveLength(6);
    expect(rows[1]).toMatchObject({ year: 2025, month: 12 });
  });
});

describe('文字', () => {
  const measure = (s: string) => [...s].length;
  it('照寬度換行，英文不從詞中間斷，超過行數加「…」', () => {
    expect(wrapText('番茄炒蛋很好吃', 3, 5, measure)).toEqual(['番茄炒', '蛋很好', '吃']);
    expect(wrapText('加一點 basil leaf 提味', 6, 5, measure)).toEqual(['加一點', 'basil', 'leaf 提', '味']);
    expect(wrapText('第一行\n第二行\n第三行', 10, 2, measure)).toEqual(['第一行', '第二行…']);
    expect(wrapText('abcdefgh', 3, 5, measure)).toEqual(['abc', 'def', 'gh']);
  });
  it('清單符號換成「・」', () => {
    expect(cardBody('- 蒜頭\n1. 爆香\n')).toBe('・蒜頭\n1. 爆香');
    expect(cardBody(null)).toBe('');
  });
});

describe('cookCardPlan', () => {
  // 限時動態：菜名一行、沒有副標題
  const story = { size: 'story' as const, available: 1392, fixed: 168, photos: 6, picked: false };

  it('限時動態心得短就放多張，最多 4 張', () => {
    expect(cookCardPlan({ ...story, bodyLines: 7 })).toEqual({ count: 4, bodyMax: 7 });
    expect(cookCardPlan({ ...story, bodyLines: 0, photos: 2 }).count).toBe(2);
  });

  it('限時動態心得長就只放一張，多給心得幾行', () => {
    expect(cookCardPlan({ ...story, bodyLines: 8 })).toEqual({ count: 1, bodyMax: 10 });
  });

  it('自己挑的一定放，心得讓位', () => {
    expect(cookCardPlan({ ...story, bodyLines: 30, photos: 3, picked: true })).toEqual({ count: 3, bodyMax: 7 });
  });

  it('直式貼文沒挑過只放一張；挑了幾張就幾張', () => {
    const post = { ...story, size: 'post' as const, available: 1142, bodyLines: 1 };
    expect(cookCardPlan(post)).toEqual({ count: 1, bodyMax: 5 });
    expect(cookCardPlan({ ...post, photos: 3, picked: true })).toEqual({ count: 3, bodyMax: 5 });
  });
});

describe('photoBoxes', () => {
  const area = { x: 64, y: 224, width: 952, height: 1000 };

  it.each([1, 2, 3, 4])('%i 張都把照片區填滿', (count) => {
    const boxes = photoBoxes(count, area);
    expect(boxes).toHaveLength(count);
    expect(boxes[0]).toMatchObject({ x: area.x, y: area.y, width: area.width });
    expect(Math.max(...boxes.map((b) => b.x + b.width))).toBe(area.x + area.width);
    expect(Math.max(...boxes.map((b) => b.y + b.height))).toBe(area.y + area.height);
  });

  it('4 張的小圖是一排 3 張', () => {
    const [big, ...small] = photoBoxes(4, area);
    expect(new Set(small.map((b) => b.y)).size).toBe(1);
    expect(small.map((b) => b.width)).toEqual([309, 309, 310]);
    expect(big!.height + 12 + small[0]!.height).toBe(area.height);
  });
});
