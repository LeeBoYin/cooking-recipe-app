import { describe, expect, it } from 'vitest';
import { autoAttachUrl, collectionCountParts, collectionCounts, collectionCovers, filterWishes, pastedUrl, sharedUrl, wishDateParts, wishesInCollection } from './model.ts';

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

describe('filterWishes', () => {
  const list = [
    { id: 'a', cooked: null, done_at: null },
    { id: 'b', cooked: { id: 'c1' }, done_at: null },
    { id: 'c', cooked: null, done_at: null },
    { id: 'd', cooked: null, done_at: '2026-12-04T00:00:00Z' },
  ];
  it('全部不動', () => expect(filterWishes(list, 'all')).toBe(list));
  it('還沒做 / 做過了，順序不變', () => {
    expect(filterWishes(list, 'todo').map((w) => w.id)).toEqual(['a', 'c']);
    expect(filterWishes(list, 'done').map((w) => w.id)).toEqual(['b', 'd']);
  });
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
  it('數量：做過了含寫出紀錄的與只標記的', () => {
    expect(collectionCounts([w('a'), w('b', true), { cooked: null, done_at: '2026-12-01' }])).toEqual({ open: 1, done: 2 });
  });
  it('數量那一行：0 的那一項不寫', () => {
    expect(collectionCountParts({ open: 5, done: 3 })).toEqual(['open', 'done']);
    expect(collectionCountParts({ open: 0, done: 3 })).toEqual(['done']);
    expect(collectionCountParts({ open: 2, done: 0 })).toEqual(['open']);
    expect(collectionCountParts({ open: 0, done: 0 })).toEqual([]);
  });
  it('封面：4 則以上拼 2×2，不到 4 則用第一則', () => {
    expect(collectionCovers([1, 2, 3, 4, 5])).toEqual([1, 2, 3, 4]);
    expect(collectionCovers([1, 2, 3])).toEqual([1]);
    expect(collectionCovers([])).toEqual([]);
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
