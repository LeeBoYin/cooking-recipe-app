import { describe, expect, it } from 'vitest';
import { backdropOpacity, distance, midpoint, pinchTransform, type Box } from './pinchZoom.ts';

const box: Box = { left: 0, top: 100, width: 400, height: 400 }; // 中心 (200, 300)

describe('pinchZoom', () => {
  it('距離與中點', () => {
    expect(distance({ x: 0, y: 0 }, { x: 3, y: 4 })).toBe(5);
    expect(midpoint({ x: 0, y: 0 }, { x: 10, y: 20 })).toEqual({ x: 5, y: 10 });
  });

  it('兩指沒動：不放大、不位移', () => {
    const s: [{ x: number; y: number }, { x: number; y: number }] = [{ x: 150, y: 300 }, { x: 250, y: 300 }];
    expect(pinchTransform(box, s, s)).toEqual({ scale: 1, tx: 0, ty: 0 });
  });

  it('倍數是距離比', () => {
    const t = pinchTransform(box, [{ x: 150, y: 300 }, { x: 250, y: 300 }], [{ x: 100, y: 300 }, { x: 300, y: 300 }]);
    expect(t.scale).toBe(2);
    expect(t.tx).toBeCloseTo(0);
    expect(t.ty).toBeCloseTo(0);
  });

  it('兩指捏小：不小於原圖', () => {
    const t = pinchTransform(box, [{ x: 100, y: 300 }, { x: 300, y: 300 }], [{ x: 190, y: 300 }, { x: 210, y: 300 }]);
    expect(t.scale).toBe(1);
  });

  it('最多放大 4 倍', () => {
    const t = pinchTransform(box, [{ x: 190, y: 300 }, { x: 210, y: 300 }], [{ x: 0, y: 300 }, { x: 400, y: 300 }]);
    expect(t.scale).toBe(4);
  });

  it('壓著的那一點跟著兩指中心走', () => {
    const start: [{ x: number; y: number }, { x: number; y: number }] = [{ x: 60, y: 200 }, { x: 140, y: 200 }]; // 中點 (100,200)
    const now: [{ x: number; y: number }, { x: number; y: number }] = [{ x: 100, y: 260 }, { x: 260, y: 260 }]; // 中點 (180,260)，距離 2 倍
    const t = pinchTransform(box, start, now);
    // 變形後 m0 的位置 = c + s(m0 − c) + t 應等於現在的中點
    const cx = 200;
    const cy = 300;
    expect(cx + t.scale * (100 - cx) + t.tx).toBeCloseTo(180);
    expect(cy + t.scale * (200 - cy) + t.ty).toBeCloseTo(260);
  });

  it('起始兩指重疊：不變形（避免除以零）', () => {
    const p = { x: 200, y: 300 };
    expect(pinchTransform(box, [p, p], [{ x: 0, y: 0 }, { x: 100, y: 0 }])).toEqual({ scale: 1, tx: 0, ty: 0 });
  });

  it('背景：原大小不暗，越大越暗但有上限', () => {
    expect(backdropOpacity(1)).toBe(0);
    expect(backdropOpacity(1.75)).toBeCloseTo(0.375);
    expect(backdropOpacity(4)).toBe(0.75);
  });
});
