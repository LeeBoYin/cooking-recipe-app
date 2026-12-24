import { describe, expect, it } from 'vitest';
import { cardBody, cookCardPlan, photoBoxes, wrapText } from './model.ts';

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

  it('限時動態心得短、或沒放心得就放多張，最多 4 張', () => {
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
    const post = { ...story, size: 'post' as const, available: 1142, bodyLines: 0 };
    expect(cookCardPlan(post)).toEqual({ count: 1, bodyMax: 5 });
    expect(cookCardPlan({ ...post, photos: 3, picked: true })).toEqual({ count: 3, bodyMax: 5 });
  });
});

describe('photoBoxes', () => {
  const area = { x: 64, y: 224, width: 952, height: 1000 };

  it.each([1, 2, 3, 4])('%i 張把照片區填滿、不重疊，第一張最大', (count) => {
    // 直式貼文與限時動態的照片區高度
    for (const height of [700, 1000, 1600]) {
      const at = { ...area, height };
      const boxes = photoBoxes(count, at);
      expect(boxes).toHaveLength(count);
      expect(Math.min(...boxes.map((b) => b.x))).toBe(at.x);
      expect(Math.min(...boxes.map((b) => b.y))).toBe(at.y);
      expect(Math.max(...boxes.map((b) => b.x + b.width))).toBe(at.x + at.width);
      expect(Math.max(...boxes.map((b) => b.y + b.height))).toBe(at.y + at.height);
      const sizes = boxes.map((b) => b.width * b.height);
      expect(sizes[0]).toBe(Math.max(...sizes));
      boxes.forEach((a, i) =>
        boxes.slice(i + 1).forEach((b) =>
          expect(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y).toBe(true),
        ),
      );
    }
  });

  it('2 張上下平分；3、4 張大圖在上、其他排成一排', () => {
    expect(new Set(photoBoxes(2, area).map((b) => b.x)).size).toBe(1);
    const [big, ...small] = photoBoxes(4, area);
    expect(new Set(small.map((b) => b.y)).size).toBe(1);
    expect(small.map((b) => b.width)).toEqual([309, 309, 310]);
    expect(big!.height + 12 + small[0]!.height).toBe(area.height);
  });
});
