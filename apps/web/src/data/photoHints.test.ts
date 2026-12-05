import { describe, expect, it } from 'vitest';
import { photoFrameRatio } from './photoHints.ts';

describe('photoFrameRatio', () => {
  it('在 4:5～1.91:1 之間照原比例', () => {
    expect(photoFrameRatio(4 / 3)).toBe(4 / 3);
    expect(photoFrameRatio(1)).toBe(1);
    expect(photoFrameRatio(16 / 9)).toBe(16 / 9);
  });
  it('比 4:5 更直的照片框停在 4:5', () => {
    expect(photoFrameRatio(3 / 4)).toBe(0.8);
    expect(photoFrameRatio(9 / 16)).toBe(0.8);
  });
  it('比 1.91:1 更橫的照片框停在 1.91:1', () => {
    expect(photoFrameRatio(3)).toBe(1.91);
  });
});
