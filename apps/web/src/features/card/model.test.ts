import { describe, expect, it } from 'vitest';
import { cardBody, cardPhotos, cookBodyMax, layoutForCount, photoBoxes, wrapText, type CookLayout } from './model.ts';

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

describe('紀錄圖卡放哪幾張', () => {
  const all = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id }));
  const shown = (layout: CookLayout, picked: string[] | null) => cardPhotos(layout, all, picked).map((p) => p.id);

  it('沒挑過：「一張」放代表照，其他版型照順序最多 4 張', () => {
    expect(shown('single', null)).toEqual(['a']);
    expect(shown('top', null)).toEqual(['a', 'b', 'c', 'd']);
    expect(cardPhotos('bottom', all.slice(0, 2), null)).toHaveLength(2);
  });

  it('自己挑的照點的順序；「一張」只放第一張，換回來還是那幾張', () => {
    expect(shown('top', ['c', 'a', 'e'])).toEqual(['c', 'a', 'e']);
    expect(shown('single', ['c', 'a', 'e'])).toEqual(['c']);
    expect(shown('bottom', ['c', 'a', 'e'])).toEqual(['c', 'a', 'e']);
  });

  it('挑得不到 2 張時換到其他版型，照順序補到 2 張；挑的不見了就當沒挑', () => {
    expect(shown('top', ['c'])).toEqual(['c', 'a']);
    expect(shown('single', ['x'])).toEqual(['a']);
  });

  it('挑完、拿掉後的版型：剩一張用「一張」，「一張」挑了兩張以上改用大圖在上', () => {
    expect(layoutForCount('single', 1)).toBe('single');
    expect(layoutForCount('single', 2)).toBe('top');
    expect(layoutForCount('bottom', 3)).toBe('bottom');
    expect(layoutForCount('bottom', 2)).toBe('bottom');
    expect(layoutForCount('top', 1)).toBe('single');
  });
});

describe('cookBodyMax', () => {
  // 限時動態：菜名一行、沒有副標題
  const story = { size: 'story' as const, available: 1392, fixed: 168 };

  it('直式貼文最多 5 行；限時動態放一張約 10 行、多張約 7 行', () => {
    expect(cookBodyMax({ ...story, size: 'post', available: 1142, photos: 1 })).toBe(5);
    expect(cookBodyMax({ ...story, photos: 1 })).toBe(10);
    expect(cookBodyMax({ ...story, photos: 3 })).toBe(7);
  });
});

describe('photoBoxes', () => {
  const area = { x: 64, y: 224, width: 952, height: 1000 };
  const layouts: CookLayout[] = ['single', 'top', 'bottom'];

  it.each([1, 2, 3, 4])('%i 張：每種版型都把照片區填滿、不重疊，第一張最大', (count) => {
    for (const layout of layouts) {
      const n = layout === 'single' ? 1 : count;
      // 直式貼文與限時動態的照片區高度
      for (const height of [700, 1000, 1600]) {
        const at = { ...area, height };
        const boxes = photoBoxes(n, at, layout);
        expect(boxes).toHaveLength(n);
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
    }
  });

  it('兩張：大圖在上是上下平分，大圖在下是左右平分', () => {
    expect(new Set(photoBoxes(2, area, 'top').map((b) => b.x)).size).toBe(1);
    expect(new Set(photoBoxes(2, area, 'bottom').map((b) => b.y)).size).toBe(1);
  });

  it('3 張以上：大圖在上或在下，小圖排成一排', () => {
    const [big, ...small] = photoBoxes(4, area, 'top');
    expect(new Set(small.map((b) => b.y)).size).toBe(1);
    expect(small.map((b) => b.width)).toEqual([309, 309, 310]);
    expect(big!.height + 12 + small[0]!.height).toBe(area.height);
    const [bottom, ...above] = photoBoxes(3, area, 'bottom');
    expect(bottom!.y).toBeGreaterThan(above[0]!.y);
  });
});
