import { describe, expect, it } from 'vitest';
import { baseSize, clampState, cropRect, frameSize, initialState, pan, zoomAt, type CropGeometry } from './cropMath.ts';

const TALL: CropGeometry = { aspect: 4 / 5, maxZoom: 2 };
const WIDE: CropGeometry = { aspect: 4 / 3, maxZoom: 2 };
const SQUARE: CropGeometry = { aspect: 1, maxZoom: 2 };

describe('cropMath（各種比例的框）', () => {
  it('縮放 1 倍：框是照片裡能放的最大一塊，置中', () => {
    // 4000x3000 的橫照片，直 4:5 的框：高填滿、寬 2400
    expect(cropRect(4000, 3000, TALL, initialState(4000, 3000))).toEqual({ x: 800, y: 0, width: 2400, height: 3000 });
    // 3000x4000 的直照片，橫 4:3 的框：寬填滿、高 2250
    expect(cropRect(3000, 4000, WIDE, initialState(3000, 4000))).toEqual({ x: 0, y: 875, width: 3000, height: 2250 });
    // 比例剛好一樣：整張
    expect(cropRect(1200, 1500, TALL, initialState(1200, 1500))).toEqual({ x: 0, y: 0, width: 1200, height: 1500 });
  });

  it('縮放 2 倍：範圍剩一半，比例不變', () => {
    const s = zoomAt(4000, 3000, WIDE, initialState(4000, 3000), 300, 2);
    const r = cropRect(4000, 3000, WIDE, s);
    expect(r).toEqual({ x: 1000, y: 750, width: 2000, height: 1500 });
    expect(r.width / r.height).toBeCloseTo(4 / 3, 5);
  });

  it('縮放不超出上下限（這篇的照片最多 2 倍）', () => {
    expect(clampState(3000, 3000, TALL, { cx: 0, cy: 0, zoom: 99 }).zoom).toBe(2);
    expect(clampState(3000, 3000, TALL, { cx: 0, cy: 0, zoom: 0.2 }).zoom).toBe(1);
  });

  it('拖曳不會離開照片的邊緣：四邊都貼齊', () => {
    const z = zoomAt(4000, 3000, TALL, initialState(4000, 3000), 300, 2);
    const topLeft = cropRect(4000, 3000, TALL, pan(4000, 3000, TALL, z, 300, 1e6, 1e6));
    expect(topLeft).toMatchObject({ x: 0, y: 0 });
    const bottomRight = cropRect(4000, 3000, TALL, pan(4000, 3000, TALL, z, 300, -1e6, -1e6));
    expect(bottomRight.x + bottomRight.width).toBe(4000);
    expect(bottomRight.y + bottomRight.height).toBe(3000);
  });

  it('縮放 1 倍時只有比較長的那個方向能拖，另一個方向貼滿', () => {
    const s = pan(4000, 3000, TALL, initialState(4000, 3000), 300, -1e6, -1e6);
    expect(cropRect(4000, 3000, TALL, s)).toEqual({ x: 1600, y: 0, width: 2400, height: 3000 });
  });

  it('往右拖，框對到照片的左側（照片跟著手指走）', () => {
    const z = zoomAt(3000, 3000, SQUARE, initialState(3000, 3000), 300, 2);
    expect(pan(3000, 3000, SQUARE, z, 300, 30, 0).cx).toBeLessThan(z.cx);
  });

  it('以框內某一點為不動點縮放：該點對到的照片位置不變', () => {
    const s0 = initialState(4000, 3000);
    const frame = 300;
    const anchor = { x: 90, y: -60 };
    const at = (s: typeof s0) => {
      const per = frameSize(4000, 3000, WIDE, s.zoom).width / frame;
      return { x: s.cx + anchor.x * per, y: s.cy + anchor.y * per };
    };
    const s1 = zoomAt(4000, 3000, WIDE, s0, frame, 1.7, anchor.x, anchor.y);
    expect(at(s1).x).toBeCloseTo(at(s0).x, 5);
    expect(at(s1).y).toBeCloseTo(at(s0).y, 5);
  });

  it('小圖也不會產生超出照片的範圍', () => {
    const r = cropRect(200, 120, TALL, { cx: 9999, cy: 9999, zoom: 1 });
    expect(r.x + r.width).toBeLessThanOrEqual(200);
    expect(r.y + r.height).toBeLessThanOrEqual(120);
    expect(r.width).toBe(96);
  });

  it('baseSize：正方形就是短邊', () => {
    expect(baseSize(4000, 3000, 1)).toEqual({ width: 3000, height: 3000 });
    expect(baseSize(3000, 4000, 1)).toEqual({ width: 3000, height: 3000 });
  });
});
