import { describe, expect, it } from 'vitest';
import { dotIndexFromX } from './photoDots.ts';

describe('dotIndexFromX', () => {
  // 5 個圓點，每格 12px，整排 60px，左邊在 x=100
  it('x 落在哪一格就是第幾張', () => {
    expect(dotIndexFromX(100, 100, 60, 5)).toBe(0);
    expect(dotIndexFromX(111, 100, 60, 5)).toBe(0);
    expect(dotIndexFromX(112, 100, 60, 5)).toBe(1);
    expect(dotIndexFromX(130, 100, 60, 5)).toBe(2);
    expect(dotIndexFromX(159, 100, 60, 5)).toBe(4);
  });
  it('超出兩端算頭尾那張', () => {
    expect(dotIndexFromX(0, 100, 60, 5)).toBe(0);
    expect(dotIndexFromX(500, 100, 60, 5)).toBe(4);
  });
  it('沒有圓點或寬度為 0 時回 0', () => {
    expect(dotIndexFromX(10, 0, 0, 5)).toBe(0);
    expect(dotIndexFromX(10, 0, 50, 0)).toBe(0);
  });
});
