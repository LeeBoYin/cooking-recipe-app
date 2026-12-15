import { describe, expect, it } from 'vitest';
import { getPhotoHint, hintToPhotos, photoFrameRatio, rememberPhotoHint } from './photoHints.ts';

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

describe('hintToPhotos', () => {
  it('沒有暫時資料是空的', () => {
    expect(hintToPhotos(undefined)).toEqual([]);
  });
  it('帶著路徑與長寬，照片框一開始就能照比例留好', () => {
    const hint = { title: '蒜頭雞湯', photos: [{ thumb_path: 't1', feed_path: 'f1', width: 1080, height: 1350 }, { thumb_path: 't2', feed_path: 'f2' }] };
    rememberPhotoHint('c1', hint);
    expect(getPhotoHint('c1')).toBe(hint);
    expect(hintToPhotos(getPhotoHint('c1'))).toEqual([
      { id: 'f1', feed_path: 'f1', thumb_path: 't1', width: 1080, height: 1350 },
      { id: 'f2', feed_path: 'f2', thumb_path: 't2', width: undefined, height: undefined },
    ]);
  });
});
