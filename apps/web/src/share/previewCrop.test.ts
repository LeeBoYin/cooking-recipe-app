import { describe, expect, it } from 'vitest';
import { coverCrop } from './previewCrop.ts';

describe('coverCrop', () => {
  it('直的照片：用滿寬度，上下裁掉一樣多', () => {
    const c = coverCrop(1280, 1600);
    expect(c.sx).toBe(0);
    expect(c.sw).toBe(1280);
    expect(c.sh).toBeCloseTo(672);
    expect(c.sy).toBeCloseTo((1600 - 672) / 2);
  });
  it('很寬的照片：用滿高度，左右裁掉一樣多', () => {
    const c = coverCrop(4000, 1000);
    expect(c.sy).toBe(0);
    expect(c.sh).toBe(1000);
    expect(c.sw).toBeCloseTo(1000 * (1200 / 630));
    expect(c.sx).toBeCloseTo((4000 - c.sw) / 2);
  });
  it('比目標小的照片也填滿，不留邊', () => {
    const c = coverCrop(600, 600);
    expect(c.sw).toBe(600);
    expect(c.sh).toBeCloseTo(315);
  });
});
