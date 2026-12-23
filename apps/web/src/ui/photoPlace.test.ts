import { describe, expect, it } from 'vitest';
import { cookPlaceKey, feedPlaceKey, FROM_FEED, placeIndex, rememberPlace } from './photoPlace.ts';

const paths = ['a', 'b', 'c'];

describe('照片看到哪一張', () => {
  it('沒看過的從第一張開始', () => {
    expect(placeIndex('new', paths)).toBe(0);
  });
  it('重新排序後還是同一張；那張不在了就回第一張', () => {
    rememberPlace('k', paths, 2);
    expect(placeIndex('k', paths)).toBe(2);
    expect(placeIndex('k', ['c', 'a', 'b'])).toBe(0);
    expect(placeIndex('k', ['b', 'c', 'a'])).toBe(1);
    expect(placeIndex('k', ['a', 'b'])).toBe(0);
  });
  it('停在第一張時，換了代表照照樣從第一張開始', () => {
    rememberPlace('k', paths, 2);
    rememberPlace('k', paths, 0);
    expect(placeIndex('k', ['b', 'c', 'a'])).toBe(0);
  });
  it('從動態進來的和卡片共用；其他入口各記各的', () => {
    expect(cookPlaceKey('1', { key: 'x', state: FROM_FEED })).toBe(feedPlaceKey('1'));
    const wall = cookPlaceKey('1', { key: 'x', state: null });
    expect(wall).not.toBe(feedPlaceKey('1'));
    expect(cookPlaceKey('1', { key: 'y', state: null })).not.toBe(wall);
  });
});
