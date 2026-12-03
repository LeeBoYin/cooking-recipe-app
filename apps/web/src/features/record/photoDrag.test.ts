import { describe, expect, it } from 'vitest';
import { autoScrollSpeed, dropSlot, previewOrder, resolveCurrent, slotShift, STEP } from './photoDrag.ts';

describe('dropSlot', () => {
  it('沒移動就留在原位', () => expect(dropSlot(2, 0, 5)).toBe(2));
  it('往右拖過半格就換到下一格', () => expect(dropSlot(2, STEP * 0.6, 5)).toBe(3));
  it('往左拖', () => expect(dropSlot(2, -STEP * 1.2, 5)).toBe(1));
  it('不超過兩端', () => {
    expect(dropSlot(0, -999, 5)).toBe(0);
    expect(dropSlot(0, 999, 10)).toBe(9);
  });
});

describe('previewOrder / slotShift', () => {
  const ids = ['a', 'b', 'c', 'd'];
  it('往後移', () => expect(previewOrder(ids, 0, 2)).toEqual(['b', 'c', 'a', 'd']));
  it('往前移', () => expect(previewOrder(ids, 3, 1)).toEqual(['a', 'd', 'b', 'c']));
  it('讓位和預覽順序一致', () => {
    for (const [from, to] of [[0, 2], [3, 1], [1, 1], [2, 0]] as const) {
      const order = previewOrder(ids, from, to);
      ids.forEach((id, i) => expect(order.indexOf(id)).toBe(i === from ? to : i + slotShift(i, from, to)));
    }
  });
});

describe('autoScrollSpeed', () => {
  it('中間不捲', () => expect(autoScrollSpeed(200, 0, 400)).toBe(0));
  it('靠左往左、靠右往右', () => {
    expect(autoScrollSpeed(10, 0, 400)).toBeLessThan(0);
    expect(autoScrollSpeed(390, 0, 400)).toBeGreaterThan(0);
  });
  it('越靠邊越快', () => expect(autoScrollSpeed(0, 0, 400)).toBeLessThan(autoScrollSpeed(30, 0, 400)));
});

describe('resolveCurrent', () => {
  it('還在就維持', () => expect(resolveCurrent(['a', 'b'], 'b', 0)).toBe('b'));
  it('被刪掉改看原位置附近', () => {
    expect(resolveCurrent(['a', 'c'], 'b', 1)).toBe('c');
    expect(resolveCurrent(['a'], 'b', 1)).toBe('a');
  });
  it('沒有照片', () => expect(resolveCurrent([], 'a', 0)).toBeNull());
});
