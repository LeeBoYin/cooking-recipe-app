import { describe, expect, it } from 'vitest';
import {
  applyToAll,
  draftOf,
  hasStrength,
  lookOf,
  setCrop,
  setLook,
  toEdit,
  undoApplyToAll,
  type Drafts,
} from './lookEdits.ts';

const crop = { cx: 0.3, cy: 0.5, zoom: 1.5 };
const none: Drafts = { a: draftOf(null), b: draftOf(null), c: draftOf(null) };

describe('每張照片的調整', () => {
  it('沒改過就是 null；選了濾鏡或裁切才有 edit', () => {
    expect(toEdit(none.a)).toBeNull();
    expect(toEdit(setLook(none, 'a', { filter: 'warm' }).a)).toEqual({ schemaVersion: 1, filter: 'warm', strength: 50 });
    expect(toEdit(setCrop(none, 'a', crop).a)).toEqual({ schemaVersion: 1, filter: 'original', strength: 50, crop });
  });

  it('強度每張各一個，換濾鏡時不變，選回原圖再選別的也還在', () => {
    let d = setLook(none, 'a', { filter: 'warm' });
    d = setLook(d, 'a', { strength: 80 });
    d = setLook(d, 'a', { filter: 'fresh' });
    expect(d.a?.strength).toBe(80);
    d = setLook(d, 'a', { filter: 'original' });
    expect(toEdit(d.a)).toBeNull(); // 選回原圖就是沒改過
    d = setLook(d, 'a', { filter: 'rich' });
    expect(d.a?.strength).toBe(80);
    expect(d.b?.strength).toBe(50); // 別張不受影響
  });

  it('連續的調整都從最新的狀態算：拉桿、換濾鏡、裁切彼此不蓋掉', () => {
    let d: Drafts = none;
    d = setLook(d, 'a', { strength: 30 });
    d = setCrop(d, 'a', crop);
    d = setLook(d, 'a', { filter: 'bright' });
    d = setLook(d, 'a', { strength: 31 });
    expect(toEdit(d.a)).toEqual({ schemaVersion: 1, filter: 'bright', strength: 31, crop });
    d = setCrop(d, 'a', undefined);
    expect(toEdit(d.a)).toEqual({ schemaVersion: 1, filter: 'bright', strength: 31 });
  });

  it('從存好的 edit 讀回來', () => {
    const d = draftOf({ schemaVersion: 1, filter: 'rich', strength: 20, crop });
    expect(d).toEqual({ filter: 'rich', strength: 20, crop });
    expect(toEdit(d)).toEqual({ schemaVersion: 1, filter: 'rich', strength: 20, crop });
  });

  it('「原圖」「自動」沒有拉桿', () => {
    expect(hasStrength('original')).toBe(false);
    expect(hasStrength('auto')).toBe(false);
    expect(hasStrength('warm')).toBe(true);
  });
});

describe('複製、貼上、全部套用', () => {
  it('複製只帶濾鏡與強度，貼上到別張不動它的裁切', () => {
    let d = setLook(none, 'a', { filter: 'fresh', strength: 70 });
    d = setCrop(d, 'a', crop);
    d = setCrop(d, 'b', { cx: 0.6, cy: 0.5, zoom: 1.2 });
    const clip = lookOf(d.a!);
    expect(clip).toEqual({ filter: 'fresh', strength: 70 });
    d = setLook(d, 'b', clip);
    expect(toEdit(d.b)).toEqual({ schemaVersion: 1, filter: 'fresh', strength: 70, crop: { cx: 0.6, cy: 0.5, zoom: 1.2 } });
  });

  it('全部套用：每一張都換成這個濾鏡與強度，裁切照舊；復原放回原本的', () => {
    let d = setLook(none, 'b', { filter: 'warm', strength: 10 });
    d = setCrop(d, 'c', crop);
    const { next, prev } = applyToAll(d, ['a', 'b', 'c'], { filter: 'rich', strength: 65 });
    for (const id of ['a', 'b', 'c']) expect(lookOf(next[id]!)).toEqual({ filter: 'rich', strength: 65 });
    expect(next.c?.crop).toEqual(crop);
    // 沒改到原本的 drafts
    expect(d.a?.filter).toBe('original');
    const back = undoApplyToAll(next, prev);
    expect(lookOf(back.a!)).toEqual({ filter: 'original', strength: 50 });
    expect(lookOf(back.b!)).toEqual({ filter: 'warm', strength: 10 });
    expect(back.c?.crop).toEqual(crop);
  });

  it('復原只放回濾鏡與強度：套用之後才改的裁切要留著', () => {
    const { next, prev } = applyToAll(none, ['a', 'b'], { filter: 'bright', strength: 40 });
    const later = setCrop(next, 'a', crop);
    const back = undoApplyToAll(later, prev);
    expect(back.a?.crop).toEqual(crop);
    expect(back.a?.filter).toBe('original');
  });
});
