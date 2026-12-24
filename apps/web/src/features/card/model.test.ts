import { describe, expect, it } from 'vitest';
import { cardBody, cookCardPlan, fullCardPlan, photoBoxes, wrapText } from './model.ts';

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

  it.each([1, 2, 3, 4])('%i 張兩種排法都把照片區填滿、不重疊，第一張最大', (count) => {
    for (const arrangement of [0, 1]) {
      const boxes = photoBoxes(count, area, arrangement);
      expect(boxes).toHaveLength(count);
      expect(Math.min(...boxes.map((b) => b.x))).toBe(area.x);
      expect(Math.min(...boxes.map((b) => b.y))).toBe(area.y);
      expect(Math.max(...boxes.map((b) => b.x + b.width))).toBe(area.x + area.width);
      expect(Math.max(...boxes.map((b) => b.y + b.height))).toBe(area.y + area.height);
      const sizes = boxes.map((b) => b.width * b.height);
      expect(sizes[0]).toBe(Math.max(...sizes));
      boxes.forEach((a, i) =>
        boxes.slice(i + 1).forEach((b) =>
          expect(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y).toBe(true),
        ),
      );
    }
  });

  it('另一種排法：2 張左右平分；3、4 張大圖在下面', () => {
    expect(photoBoxes(2, area, 1).map((b) => b.y)).toEqual([area.y, area.y]);
    const [big, ...small] = photoBoxes(3, area, 1);
    expect(big!.y).toBeGreaterThan(small[0]!.y);
  });

  it('4 張的小圖是一排 3 張', () => {
    const [big, ...small] = photoBoxes(4, area);
    expect(new Set(small.map((b) => b.y)).size).toBe(1);
    expect(small.map((b) => b.width)).toEqual([309, 309, 310]);
    expect(big!.height + 12 + small[0]!.height).toBe(area.height);
  });
});

describe('fullCardPlan', () => {
  it.each([
    [1350, 40],
    [1920, 160],
  ])('高 %i：最長的菜名、副標題和 3 行心得，照片還有 60%%', (height, bottom) => {
    const plan = fullCardPlan({ height, bottom, titleLines: 2, subtitle: true, bodyLines: 30 });
    expect(plan.bodyMax).toBe(3);
    expect(height - plan.barHeight).toBeGreaterThanOrEqual(height * 0.6);
  });

  it('沒放心得時黑底比較矮；放不下時先截心得', () => {
    const base = { height: 1350, bottom: 40, titleLines: 1, subtitle: false };
    expect(fullCardPlan({ ...base, bodyLines: 0 }).barHeight).toBeLessThan(fullCardPlan({ ...base, bodyLines: 1 }).barHeight);
    expect(fullCardPlan({ ...base, height: 900, titleLines: 2, subtitle: true, bodyLines: 3 }).bodyMax).toBeLessThan(3);
  });
});
