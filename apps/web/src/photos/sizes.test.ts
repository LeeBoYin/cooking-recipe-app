import { describe, expect, it } from 'vitest';
import { DRAFT_ORIGINAL_EDGES, PHOTO_FILE_MAX_BYTES, encodeWithinLimit, fitLongEdge } from './sizes.ts';

describe('fitLongEdge', () => {
  it('長邊縮到上限，維持比例', () => {
    expect(fitLongEdge(3000, 2000, 1500)).toEqual({ width: 1500, height: 1000 });
  });
  it('不夠大就不放大', () => {
    expect(fitLongEdge(300, 200, 1600)).toEqual({ width: 300, height: 200 });
  });
});

describe('encodeWithinLimit（草稿的原圖：3200px，太大改 2400px）', () => {
  const fake = (sizes: Record<number, number>) => async (edge: number) => ({ size: sizes[edge] as number });
  it('3200px 不超過 2 MB 就用 3200px', async () => {
    const r = await encodeWithinLimit(DRAFT_ORIGINAL_EDGES, PHOTO_FILE_MAX_BYTES, fake({ 3200: 800_000, 2400: 500_000 }));
    expect(r.edge).toBe(3200);
  });
  it('剛好 2 MB 還可以', async () => {
    const r = await encodeWithinLimit(DRAFT_ORIGINAL_EDGES, PHOTO_FILE_MAX_BYTES, fake({ 3200: PHOTO_FILE_MAX_BYTES, 2400: 1 }));
    expect(r.edge).toBe(3200);
  });
  it('超過 2 MB 改用 2400px', async () => {
    const r = await encodeWithinLimit(DRAFT_ORIGINAL_EDGES, PHOTO_FILE_MAX_BYTES, fake({ 3200: PHOTO_FILE_MAX_BYTES + 1, 2400: 1_500_000 }));
    expect(r.edge).toBe(2400);
    expect(r.blob.size).toBe(1_500_000);
  });
  it('都超過就用最小的那一種', async () => {
    const r = await encodeWithinLimit(DRAFT_ORIGINAL_EDGES, PHOTO_FILE_MAX_BYTES, fake({ 3200: 3e6, 2400: 2.5e6 }));
    expect(r.edge).toBe(2400);
  });
});
