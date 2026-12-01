import { describe, expect, it } from 'vitest';
import { fitLongEdge } from './sizes.ts';

describe('fitLongEdge', () => {
  it('長邊縮到上限，維持比例', () => {
    expect(fitLongEdge(3000, 2000, 1500)).toEqual({ width: 1500, height: 1000 });
  });
  it('不夠大就不放大', () => {
    expect(fitLongEdge(300, 200, 1600)).toEqual({ width: 300, height: 200 });
  });
});
