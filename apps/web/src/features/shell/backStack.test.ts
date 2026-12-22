import { describe, expect, it } from 'vitest';
import { hasInAppBack, isAboveFeedBelow, needsFeedBelow, rememberFeedBelow, takeExitToFeed } from './backStack.ts';

const isInner = (p: string) => p.startsWith('/cook/') || p.startsWith('/post/') || p.startsWith('/feedback/');

describe('needsFeedBelow', () => {
  it('從外面直接打開內頁（點推播、連結）：要墊動態', () => {
    expect(needsFeedBelow(null, '/cook/c1', isInner)).toBe(true);
    expect(needsFeedBelow({}, '/post/p1', isInner)).toBe(true);
    expect(needsFeedBelow(undefined, '/feedback/f1', isInner)).toBe(true);
  });

  it('打開的是主要畫面：不墊', () => {
    expect(needsFeedBelow(null, '/', isInner)).toBe(false);
    expect(needsFeedBelow(null, '/me', isInner)).toBe(false);
  });

  it('App 內推進來的、或重新整理（state 已經有 idx）：不墊', () => {
    expect(needsFeedBelow({ idx: 0 }, '/cook/c1', isInner)).toBe(false);
    expect(needsFeedBelow({ idx: 3, key: 'k' }, '/cook/c1', isInner)).toBe(false);
  });
});

describe('hasInAppBack', () => {
  it('第 0 筆或沒有 idx：沒有上一頁', () => {
    expect(hasInAppBack(null)).toBe(false);
    expect(hasInAppBack({ idx: 0 })).toBe(false);
  });
  it('第 1 筆以後：有上一頁', () => {
    expect(hasInAppBack({ idx: 1 })).toBe(true);
  });
});

describe('在墊出來的那一頁返回', () => {
  const memory = () => {
    const data = new Map<string, string>();
    return {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
      removeItem: (k: string) => void data.delete(k),
    };
  };

  it('第 1 筆往回退一步：改成換到動態，只一次', () => {
    const store = memory();
    rememberFeedBelow(store, null, true);
    expect(takeExitToFeed(store, { idx: 1 }, -1)).toBe(true);
    expect(takeExitToFeed(store, { idx: 1 }, -1)).toBe(false);
  });

  it('更上面幾頁、或往前走：照常', () => {
    const store = memory();
    rememberFeedBelow(store, null, true);
    expect(takeExitToFeed(store, { idx: 2 }, -1)).toBe(false);
    expect(takeExitToFeed(store, { idx: 1 }, 1)).toBe(false);
    // 重新整理不會把記號弄掉
    rememberFeedBelow(store, { idx: 2 }, false);
    expect(takeExitToFeed(store, { idx: 1 }, -1)).toBe(true);
  });

  it('看現在是不是停在墊出來的那一頁：只看不拿掉記號', () => {
    const store = memory();
    rememberFeedBelow(store, null, true);
    expect(isAboveFeedBelow(store, { idx: 1 })).toBe(true);
    expect(isAboveFeedBelow(store, { idx: 2 })).toBe(false);
    expect(takeExitToFeed(store, { idx: 1 }, -1)).toBe(true);
    expect(isAboveFeedBelow(store, { idx: 1 })).toBe(false);
  });

  it('沒有墊過（從主要畫面打開）：照常', () => {
    const store = memory();
    rememberFeedBelow(store, null, true);
    rememberFeedBelow(store, null, false);
    expect(takeExitToFeed(store, { idx: 1 }, -1)).toBe(false);
  });

  it('沒有 sessionStorage：照常', () => {
    rememberFeedBelow(null, null, true);
    expect(takeExitToFeed(null, { idx: 1 }, -1)).toBe(false);
  });
});
