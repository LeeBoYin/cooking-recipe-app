import { describe, expect, it } from 'vitest';
import { FOOTER_HEIGHT, cardInner, type CollagePhoto } from './collage.ts';
import type { CardSize, Rect } from './model.ts';
import { PROFILE_STYLES, profileContent, profileFrames, type ProfileStyle } from './profile.ts';

// 一道菜 n 張照片，cookId、versionId 都用同一個代號
const dish = (id: string, n = 1, title = id): CollagePhoto[] =>
  Array.from({ length: n }, (_, i) => ({
    id: `${id}.${i}`, cookId: id, versionId: id, title, cookedOn: '2026-12-01',
    thumb: `${id}_t`, feed: `${id}_f`, full: id, width: 1200, height: 900,
  }));
const none = new Set<string>();
const noStar = new Map<string, string>();
const ids = (list: CollagePhoto[]) => list.map((p) => p.id);
const many = Array.from({ length: 12 }, (_, i) => dish(`d${i}`)).flat();

describe('放哪些照片與菜名', () => {
  it('照片放 6 張、代號放 3 張、菜單列 8 道菜配 3 張照片', () => {
    const count = (style: ProfileStyle) => {
      const c = profileContent(style, many, none, null, noStar);
      return [c.shown.length, c.dishes.length];
    };
    expect(count('photos')).toEqual([6, 6]);
    expect(count('code')).toEqual([3, 3]);
    expect(count('menu')).toEqual([3, 8]);
  });

  it('自動挑跳過「只有自己」的紀錄；自己挑的照放', () => {
    const all = [...dish('secret'), ...dish('a'), ...dish('b')];
    const hidden = new Set(['secret']);
    for (const style of ['photos', 'code', 'menu'] as const) {
      const c = profileContent(style, all, hidden, null, noStar);
      expect(ids(c.picked)).toEqual(['a.0', 'b.0']);
      expect(c.dishes).not.toContain('secret');
    }
    expect(ids(profileContent('photos', all, hidden, ['secret.0'], noStar).shown)).toEqual(['secret.0']);
  });

  it('沒有照片、或全部都是「只有自己」時，只有不放照片的兩款，預設插圖', () => {
    const plain = { available: ['art', 'words'], shown: [] };
    expect(profileContent('photos', [], none, null, noStar)).toMatchObject({ ...plain, style: 'art' });
    expect(profileContent('menu', dish('a'), new Set(['a']), null, noStar)).toMatchObject({ ...plain, style: 'art' });
    expect(profileContent('words', [], none, null, noStar).style).toBe('words');
  });

  it('有照片的人也能選不放照片的款式；挑過照片也不會放上去', () => {
    for (const style of ['art', 'words'] as const) {
      const c = profileContent(style, many, none, ['d1.0'], noStar);
      expect(c).toMatchObject({ style, shown: [], dishes: [] });
      expect(c.available).toEqual(PROFILE_STYLES);
    }
  });

  it('菜單上同名的菜只列一次', () => {
    const all = [...dish('a', 2, '滷肉飯'), ...dish('b', 1, '滷肉飯'), ...dish('c', 1, '三杯雞')];
    expect(profileContent('menu', all, none, null, noStar).dishes).toEqual(['滷肉飯', '三杯雞']);
  });
});

describe('位置', () => {
  const overlap = (a: Rect, b: Rect) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

  it('每種款式、尺寸、張數都在框裡、互不重疊，也不蓋到字標', () => {
    for (const size of ['post', 'story'] as CardSize[]) {
      const inner = cardInner(size);
      for (const style of PROFILE_STYLES) {
        for (let n = 1; n <= 9; n += 1) {
          const { shown, dishes } = profileContent(style, many, none, many.slice(0, n).map((p) => p.id), noStar);
          const frames = profileFrames(style, size, shown, style === 'menu' ? dishes.length : 0);
          const boxes = [...frames.photos, ...frames.names, frames.code];
          for (const b of boxes) {
            expect(b.width).toBeGreaterThan(0);
            expect(b.height).toBeGreaterThan(0);
            expect(b.x).toBeGreaterThanOrEqual(inner.x);
            expect(b.y).toBeGreaterThanOrEqual(inner.y);
            expect(b.x + b.width).toBeLessThanOrEqual(inner.x + inner.width);
            expect(b.y + b.height).toBeLessThanOrEqual(inner.y + inner.height - FOOTER_HEIGHT);
          }
          boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => expect(overlap(a, b), `${style} ${size} ${n}`).toBe(false)));
        }
      }
    }
  });
});
