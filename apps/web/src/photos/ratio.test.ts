import { describe, expect, it } from 'vitest';
import { coverCrop, matchesRatio, nearestRatio, ratioFrame, RATIO_VALUE } from './ratio.ts';

describe('nearestRatio', () => {
  it('直的用 4:5、橫的用 4:3、接近正方形的用 1:1', () => {
    expect(nearestRatio(3 / 4)).toBe('tall'); // iPhone 直拍
    expect(nearestRatio(9 / 16)).toBe('tall');
    expect(nearestRatio(4 / 3)).toBe('wide');
    expect(nearestRatio(16 / 9)).toBe('wide');
    expect(nearestRatio(1)).toBe('square');
    expect(nearestRatio(0.95)).toBe('square');
    expect(nearestRatio(1.1)).toBe('square');
  });
  it('尺寸不明時用方的', () => {
    expect(nearestRatio(0)).toBe('square');
    expect(nearestRatio(NaN)).toBe('square');
  });
});

describe('matchesRatio', () => {
  it('誤差 2% 以內算符合（和資料庫相同）', () => {
    expect(matchesRatio(1280, 1600, 'tall')).toBe(true);
    expect(matchesRatio(1285, 1600, 'tall')).toBe(true);
    expect(matchesRatio(1200, 1600, 'tall')).toBe(false);
    expect(matchesRatio(1600, 1200, 'wide')).toBe(true);
    expect(matchesRatio(1600, 1600, 'square')).toBe(true);
    expect(matchesRatio(1600, 1200, 'square')).toBe(false);
  });
  it('尺寸不明不算符合', () => {
    expect(matchesRatio(0, 0, 'square')).toBe(false);
  });
});

describe('coverCrop', () => {
  it('橫的照片裁成直的：留中間一條', () => {
    expect(coverCrop(1600, 1200, 'tall')).toEqual({ x: 320, y: 0, width: 960, height: 1200 });
  });
  it('直的照片裁成橫的：留中間一段', () => {
    expect(coverCrop(1200, 1600, 'wide')).toEqual({ x: 0, y: 350, width: 1200, height: 900 });
  });
  it('裁出來的比例都在 2% 以內，而且不超出照片', () => {
    for (const [w, h] of [[1600, 900], [900, 1600], [1600, 1600], [1600, 1280], [333, 777]] as const) {
      for (const ratio of ['tall', 'square', 'wide'] as const) {
        const c = coverCrop(w, h, ratio);
        expect(matchesRatio(c.width, c.height, ratio)).toBe(true);
        expect(c.x).toBeGreaterThanOrEqual(0);
        expect(c.y).toBeGreaterThanOrEqual(0);
        expect(c.x + c.width).toBeLessThanOrEqual(w);
        expect(c.y + c.height).toBeLessThanOrEqual(h);
      }
    }
  });
  it('本來就符合的整張都留著', () => {
    expect(coverCrop(1280, 1600, 'tall')).toEqual({ x: 0, y: 0, width: 1280, height: 1600 });
  });
});

describe('ratioFrame', () => {
  it('正方形的格子裡，直的貼齊上下、橫的貼齊左右', () => {
    expect(ratioFrame('square')).toEqual({ width: 100, height: 100 });
    expect(ratioFrame('tall')).toEqual({ width: 80, height: 100 });
    expect(ratioFrame('wide').width).toBe(100);
    expect(ratioFrame('wide').height).toBeCloseTo(75);
    for (const r of ['tall', 'square', 'wide'] as const) {
      const f = ratioFrame(r);
      expect(f.width / f.height).toBeCloseTo(RATIO_VALUE[r]);
    }
  });

  it('直接給寬高比（舊紀錄）：框的比例就是那個比例', () => {
    const f = ratioFrame(1.5);
    expect(f.width).toBe(100);
    expect(f.width / f.height).toBeCloseTo(1.5);
    const g = ratioFrame(0.8);
    expect(g.height).toBe(100);
    expect(g.width / g.height).toBeCloseTo(0.8);
  });
});
