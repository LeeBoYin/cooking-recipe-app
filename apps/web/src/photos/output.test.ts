import { describe, expect, it } from 'vitest';
import { needsOutput, outputKey, outputSpecOf } from './output.ts';

const edit = (crop?: { cx: number; cy: number; zoom: number }) => ({ schemaVersion: 1 as const, filter: 'original' as const, strength: 50, ...(crop ? { crop } : {}) });

describe('輸出參數', () => {
  it('outputSpecOf：沒裁切的位置只有比例；有就帶上整理過的位置', () => {
    expect(outputSpecOf('tall', null)).toEqual({ ratio: 'tall' });
    expect(outputSpecOf('tall', edit())).toEqual({ ratio: 'tall' });
    expect(outputSpecOf('tall', edit({ cx: 0.5, cy: 0.5, zoom: 1 }))).toEqual({ ratio: 'tall' });
    expect(outputSpecOf('tall', edit({ cx: 0.3, cy: 0.52, zoom: 1.5 }))).toEqual({ ratio: 'tall', crop: { cx: 0.3, cy: 0.52, zoom: 1.5 } });
  });

  it('outputKey：參數一樣才是同一個輸出；沒裁切的 key 維持只有比例', () => {
    expect(outputKey({ ratio: 'tall' })).toBe('tall');
    expect(outputKey({ ratio: 'tall', crop: { cx: 0.5, cy: 0.5, zoom: 1 } })).toBe('tall');
    const a = outputKey({ ratio: 'tall', crop: { cx: 0.3, cy: 0.5, zoom: 1.5 } });
    expect(a).not.toBe('tall');
    expect(outputKey({ ratio: 'tall', crop: { cx: 0.30001, cy: 0.5, zoom: 1.5 } })).toBe(a);
    expect(outputKey({ ratio: 'tall', crop: { cx: 0.4, cy: 0.5, zoom: 1.5 } })).not.toBe(a);
    expect(outputKey({ ratio: 'wide', crop: { cx: 0.3, cy: 0.5, zoom: 1.5 } })).not.toBe(a);
  });

  it('needsOutput：比例符合、尺寸夠小、沒裁切就不用輸出；有裁切一定要輸出', () => {
    const fits = { width: 1280, height: 1600 };
    expect(needsOutput(fits, { ratio: 'tall' })).toBe(false);
    expect(needsOutput(fits, { ratio: 'tall', crop: { cx: 0.5, cy: 0.5, zoom: 1 } })).toBe(false);
    expect(needsOutput(fits, { ratio: 'tall', crop: { cx: 0.4, cy: 0.5, zoom: 1.3 } })).toBe(true);
    // 比例不符、超過 1600px 照舊
    expect(needsOutput({ width: 1600, height: 1200 }, { ratio: 'tall' })).toBe(true);
    expect(needsOutput({ width: 2560, height: 3200 }, { ratio: 'tall' })).toBe(true);
  });

  it('調色：outputSpecOf 帶濾鏡與強度，原圖沒有', () => {
    const look = (filter: 'original' | 'auto' | 'warm', strength = 50) => ({ schemaVersion: 1 as const, filter, strength });
    expect(outputSpecOf('tall', look('original', 80))).toEqual({ ratio: 'tall' });
    expect(outputSpecOf('tall', look('warm', 80))).toEqual({ ratio: 'tall', filter: 'warm', strength: 80 });
    expect(outputSpecOf('tall', { ...look('warm', 20), crop: { cx: 0.3, cy: 0.5, zoom: 1.5 } })).toEqual({
      ratio: 'tall',
      crop: { cx: 0.3, cy: 0.5, zoom: 1.5 },
      filter: 'warm',
      strength: 20,
    });
  });

  it('調色：outputKey 濾鏡或強度不一樣就是不同的輸出；原圖、自動不看強度', () => {
    const base = outputKey({ ratio: 'tall' });
    expect(outputKey({ ratio: 'tall', filter: 'original', strength: 70 })).toBe(base);
    const auto = outputKey({ ratio: 'tall', filter: 'auto' });
    expect(auto).not.toBe(base);
    expect(outputKey({ ratio: 'tall', filter: 'auto', strength: 10 })).toBe(auto);
    const warm = outputKey({ ratio: 'tall', filter: 'warm', strength: 50 });
    expect(warm).not.toBe(auto);
    expect(outputKey({ ratio: 'tall', filter: 'warm', strength: 51 })).not.toBe(warm);
    expect(outputKey({ ratio: 'tall', filter: 'rich', strength: 50 })).not.toBe(warm);
    expect(outputKey({ ratio: 'tall', filter: 'warm', strength: 50, crop: { cx: 0.3, cy: 0.5, zoom: 1.5 } })).not.toBe(warm);
  });

  it('調色：比例、尺寸都符合也要輸出；原圖不用', () => {
    const fits = { width: 1280, height: 1600 };
    expect(needsOutput(fits, { ratio: 'tall', filter: 'original' })).toBe(false);
    expect(needsOutput(fits, { ratio: 'tall', filter: 'auto' })).toBe(true);
    expect(needsOutput(fits, { ratio: 'tall', filter: 'warm', strength: 0 })).toBe(true);
  });
});
