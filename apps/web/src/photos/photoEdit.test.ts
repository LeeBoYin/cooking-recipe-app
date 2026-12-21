import { describe, expect, it } from 'vitest';
import type { PhotoEdit } from '../data/cooks.ts';
import {
  cropFromState,
  cropRectFor,
  normalizeCrop,
  normalizeEdit,
  parseEdit,
  sameEdit,
  stateFromCrop,
  viewRect,
} from './photoEdit.ts';
import { coverCrop } from './ratio.ts';

const edit = (crop?: { cx: number; cy: number; zoom: number }, filter: PhotoEdit['filter'] = 'original', strength = 50): PhotoEdit => ({
  schemaVersion: 1,
  filter,
  strength,
  ...(crop ? { crop } : {}),
});

describe('normalizeCrop / normalizeEdit（沒改過就是空的，和資料庫的 edit 檢查一致）', () => {
  it('置中、不放大就是沒有裁切', () => {
    expect(normalizeCrop({ cx: 0.5, cy: 0.5, zoom: 1 })).toBeUndefined();
    expect(normalizeCrop({ cx: 0.50003, cy: 0.4999, zoom: 1.0001 })).toBeUndefined();
    expect(normalizeCrop(undefined)).toBeUndefined();
  });

  it('有動過的位置：取小數、夾在 0–1 與 1–2 之間（資料庫的格式）', () => {
    expect(normalizeCrop({ cx: 0.123456789, cy: 0.9, zoom: 1.23456 })).toEqual({ cx: 0.1235, cy: 0.9, zoom: 1.235 });
    expect(normalizeCrop({ cx: -1, cy: 3, zoom: 9 })).toEqual({ cx: 0, cy: 1, zoom: 2 });
    expect(normalizeCrop({ cx: Number.NaN, cy: 0.5, zoom: 1 })).toBeUndefined();
  });

  it('原圖又沒有裁切：整個 edit 是 null；有裁切就留著，濾鏡與強度照舊', () => {
    expect(normalizeEdit(edit())).toBeNull();
    expect(normalizeEdit(edit({ cx: 0.5, cy: 0.5, zoom: 1 }))).toBeNull();
    expect(normalizeEdit(null)).toBeNull();
    expect(normalizeEdit(edit({ cx: 0.3, cy: 0.5, zoom: 1.5 }, 'warm', 70))).toEqual(edit({ cx: 0.3, cy: 0.5, zoom: 1.5 }, 'warm', 70));
    // 有濾鏡、沒有裁切：還是有編輯
    expect(normalizeEdit(edit(undefined, 'bright', 30))).toEqual(edit(undefined, 'bright', 30));
  });

  it('sameEdit：整理過再比；位置差一點點算一樣', () => {
    expect(sameEdit(null, edit())).toBe(true);
    expect(sameEdit(edit({ cx: 0.3, cy: 0.5, zoom: 1.5 }), edit({ cx: 0.30001, cy: 0.5, zoom: 1.5 }))).toBe(true);
    expect(sameEdit(edit({ cx: 0.3, cy: 0.5, zoom: 1.5 }), null)).toBe(false);
    expect(sameEdit(edit({ cx: 0.3, cy: 0.5, zoom: 1.5 }), edit({ cx: 0.4, cy: 0.5, zoom: 1.5 }))).toBe(false);
  });

  it('parseEdit：資料庫讀回來的 jsonb；格式不對當作沒有', () => {
    expect(parseEdit({ schemaVersion: 1, filter: 'original', strength: 50, crop: { cx: 0.3, cy: 0.5, zoom: 1.5 } })).toEqual(
      edit({ cx: 0.3, cy: 0.5, zoom: 1.5 }),
    );
    expect(parseEdit({ schemaVersion: 1, filter: 'original', strength: 50 })).toBeNull();
    expect(parseEdit({ schemaVersion: 2, filter: 'original', strength: 50 })).toBeNull();
    expect(parseEdit({ schemaVersion: 1, filter: 'nope', strength: 50 })).toBeNull();
    expect(parseEdit(null)).toBeNull();
    expect(parseEdit([1])).toBeNull();
  });
});

describe('裁切的範圍', () => {
  it('沒有裁切：和原本置中裁一模一樣', () => {
    for (const [w, h] of [[3200, 2400], [2400, 3200], [1500, 1500]] as const) {
      for (const ratio of ['tall', 'square', 'wide'] as const) {
        expect(cropRectFor(w, h, ratio, undefined)).toEqual(coverCrop(w, h, ratio));
      }
    }
  });

  it('左邊的 1/4（cx 在左、放大 2 倍）：切到的是照片左側', () => {
    // 3200x2400 橫照片、方形框：縮放 1 倍是 2400x2400，放大 2 倍是 1200x1200
    const r = cropRectFor(3200, 2400, 'square', { cx: 0.2, cy: 0.5, zoom: 2 });
    expect(r.width).toBe(1200);
    expect(r.height).toBe(1200);
    expect(r.x).toBe(Math.round(0.2 * 3200 - 600));
    expect(r.y).toBe(600);
  });

  it('位置超出照片：照現在的比例夾回來（換了比例之後）', () => {
    // 原本在方形框裡貼著右邊，換成直 4:5 之後框更窄，仍在照片裡
    const crop = { cx: 0.99, cy: 0.5, zoom: 1.2 };
    const r = cropRectFor(4000, 3000, 'tall', crop);
    expect(r.x + r.width).toBeLessThanOrEqual(4000);
    expect(r.x).toBeGreaterThanOrEqual(0);
  });

  it('stateFromCrop 與 cropFromState 來回一致', () => {
    const s = stateFromCrop(3200, 2400, 'wide', { cx: 0.4, cy: 0.5, zoom: 1.6 });
    expect(cropFromState(3200, 2400, 'wide', s)).toEqual({ cx: 0.4, cy: 0.5, zoom: 1.6 });
    // 回到置中、不放大：沒有裁切
    expect(cropFromState(3200, 2400, 'wide', stateFromCrop(3200, 2400, 'wide', undefined))).toBeUndefined();
  });

  it('viewRect：外面的框是方形時，從裁好的樣子置中取一塊', () => {
    const frame = cropRectFor(3200, 2400, 'tall', undefined);
    const v = viewRect(3200, 2400, 'tall', undefined, 1);
    expect(v.width).toBeCloseTo(v.height, 5);
    expect(v.width).toBe(frame.width);
    expect(v.y).toBeCloseTo(frame.y + (frame.height - frame.width) / 2, 5);
    // 不給 viewAspect 就是框本身
    expect(viewRect(3200, 2400, 'tall', undefined)).toEqual(frame);
  });
});
