import { describe, expect, it } from 'vitest';
import { autoAttachUrl, checklistRows, collectionCovers, pastedUrl, sharedUrl, splitWishes, wishDateParts, wishesInCollection } from './model.ts';

describe('sharedUrl', () => {
  it('url 欄位是網址就直接用', () => {
    expect(sharedUrl({ url: 'https://youtu.be/abc12345678', text: '看這個' })).toBe('https://youtu.be/abc12345678');
  });
  it('url 空的時候從 text 抓第一個網址', () => {
    expect(sharedUrl({ url: '', text: '超好吃的紅燒肉 https://youtu.be/abc12345678 快看' })).toBe('https://youtu.be/abc12345678');
  });
  it('text 和 url 都沒有時看 title', () => {
    expect(sharedUrl({ title: 'https://example.com/recipe' })).toBe('https://example.com/recipe');
  });
  it('找不到網址回 null', () => {
    expect(sharedUrl({ url: null, text: '只有文字', title: '' })).toBeNull();
    expect(sharedUrl({})).toBeNull();
  });
});

describe('pastedUrl', () => {
  it('整段話裡抓網址', () => {
    expect(pastedUrl(' 推薦 https://example.com/a。 ')).toBe('https://example.com/a');
  });
  it('沒有網址就原樣（去頭尾空白）', () => {
    expect(pastedUrl('  abc ')).toBe('abc');
  });
});

describe('splitWishes', () => {
  const list = [
    { id: 'a', cooked: null, done_at: null },
    { id: 'b', cooked: { cooked_on: '2026-12-01' }, done_at: null },
    { id: 'c', cooked: null, done_at: null },
    { id: 'd', cooked: null, done_at: new Date(2026, 11, 4, 10).toISOString() },
    { id: 'e', cooked: { cooked_on: '2026-12-04' }, done_at: null },
    { id: 'f', cooked: { cooked_on: '2026-12-01' }, done_at: null },
  ];
  it('還沒做：照原本的順序', () => {
    expect(splitWishes(list).todo.map((w) => w.id)).toEqual(['a', 'c']);
  });
  it('做過了：做過的時間新的在前（紀錄用紀錄的日期，只標記的用標記時間），同一天照原本的順序', () => {
    expect(splitWishes(list).done.map((w) => w.id)).toEqual(['d', 'e', 'b', 'f']);
  });
  it('沒有想做', () => expect(splitWishes([])).toEqual({ todo: [], done: [] }));
});

describe('wishDateParts', () => {
  const now = new Date(2026, 11, 4);
  it('今年只有月日', () => expect(wishDateParts(new Date(2026, 11, 1), now)).toEqual({ month: 12, day: 1 }));
  it('往年加年份', () => expect(wishDateParts(new Date(2025, 0, 9), now)).toEqual({ year: 2025, month: 1, day: 9 }));
});

describe('autoAttachUrl', () => {
  it('有完整網址才自動抓（含 YouTube 短網址與追蹤參數）', () => {
    expect(autoAttachUrl('https://youtu.be/-_WPJZOfQAk?si=f2Qf7IOn6Z4xvuMX')).toBe('https://youtu.be/-_WPJZOfQAk?si=f2Qf7IOn6Z4xvuMX');
    expect(autoAttachUrl(' 看這個 https://example.com/a ')).toBe('https://example.com/a');
  });
  it('還在打字、只打網域或空白都不抓', () => {
    expect(autoAttachUrl('')).toBeNull();
    expect(autoAttachUrl('http')).toBeNull();
    expect(autoAttachUrl('youtube.com/watch?v=x')).toBeNull();
  });
});

describe('想做的清單', () => {
  const w = (id: string, done = false) => ({ id, cooked: done ? {} : null, done_at: null });
  it('封面：最近加入清單的 4 則，同時加進來的照原本的順序', () => {
    const at = (wishId: string, day: number, collectionId = 'x') => ({ collectionId, wishId, addedAt: `2026-12-0${day}T00:00:00+00:00` });
    const items = [at('a', 1), at('b', 3), at('c', 1), at('d', 2), at('e', 5), at('a', 9, 'y')];
    const wishes = ['a', 'b', 'c', 'd', 'e'].map((id) => w(id));
    expect(collectionCovers(wishes, items, 'x').map((v) => v.id)).toEqual(['e', 'b', 'd', 'a']);
    expect(collectionCovers([], items, 'x')).toEqual([]);
  });
  it('封面：先放還沒做的，不夠 4 則才補做過的', () => {
    const at = (wishId: string, day: number) => ({ collectionId: 'x', wishId, addedAt: `2026-12-0${day}T00:00:00+00:00` });
    const items = [at('a', 1), at('b', 2), at('c', 3), at('d', 4), at('e', 5)];
    const wishes = [w('a'), w('b', true), w('c'), w('d', true), w('e', true)];
    expect(collectionCovers(wishes, items, 'x').map((v) => v.id)).toEqual(['c', 'a', 'e', 'd']);
  });
  it('清單裡的想做照原本的順序', () => {
    const items = [
      { collectionId: 'x', wishId: 'c' },
      { collectionId: 'x', wishId: 'a' },
      { collectionId: 'y', wishId: 'b' },
    ];
    expect(wishesInCollection([w('c'), w('b'), w('a')], items, 'x').map((v) => v.id)).toEqual(['c', 'a']);
  });
});

describe('checklistRows', () => {
  const all = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => ({ id }));
  const ids = (opts: Partial<{ preselected: string[]; created: string[]; expanded: boolean }>, list = all) => {
    const r = checklistRows(list, { preselected: [], created: [], expanded: false, ...opts });
    return [r.rows.map((c) => c.id).join(''), r.hasMore];
  };
  it('收起時露 3 個', () => {
    expect(ids({})).toEqual(['abc', true]);
  });
  it('只藏得掉一個時直接全列', () => {
    expect(ids({}, all.slice(0, 4))).toEqual(['abcd', false]);
    expect(ids({}, all.slice(0, 5))).toEqual(['abc', true]);
  });
  it('打開時就勾好的排最前面', () => {
    expect(ids({ preselected: ['e'] })).toEqual(['eab', true]);
  });
  it('新建的排最上面，原本露出的不會被擠掉', () => {
    expect(ids({ preselected: ['e'], created: ['f'] })).toEqual(['feab', true]);
  });
  it('展開後全列，順序不變', () => {
    expect(ids({ preselected: ['e'], expanded: true })).toEqual(['eabcdf', false]);
  });
});
