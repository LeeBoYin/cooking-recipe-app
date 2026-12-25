import { describe, expect, it } from 'vitest';
import { forgetFeedBelow, hasInAppBack, isAboveFeedBelow, needsFeedBelow, padFeedAfterTouch, rememberFeedBelow, takeExitToFeed } from './backStack.ts';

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

  it('退到墊的動態後，再從動態打開的內頁照常返回', () => {
    const store = memory();
    rememberFeedBelow(store, null, true);
    forgetFeedBelow(store, { idx: 1 });
    expect(isAboveFeedBelow(store, { idx: 1 })).toBe(true);
    forgetFeedBelow(store, { idx: 0 });
    expect(isAboveFeedBelow(store, { idx: 1 })).toBe(false);
  });

  // 假的瀏覽紀錄：只有這裡用到的 replaceState、pushState
  const fakeHistory = (entries: { state: unknown; url: string }[]) => ({
    entries,
    get state() {
      return entries.at(-1)?.state;
    },
    replaceState: (state: unknown, _: string, url?: string | URL | null) => void entries.splice(-1, 1, { state, url: String(url) }),
    pushState: (state: unknown, _: string, url?: string | URL | null) => void entries.push({ state, url: String(url) }),
  });
  const opened = () =>
    fakeHistory([
      { state: { idx: 0, key: 'a' }, url: '/' },
      { state: { idx: 1, key: 'b', usr: null }, url: '/cook/c1#comments' },
    ]);

  it('碰過畫面後再墊一次：底下是動態、內頁的網址與 state 不變，只做一次，返回照樣換到動態', () => {
    const store = memory();
    rememberFeedBelow(store, null, true);
    const history = opened();
    expect(padFeedAfterTouch(store, history, '/cook/c1#comments')).toBe(2);
    expect(history.entries.map((e) => e.url)).toEqual(['/', '/', '/cook/c1#comments']);
    expect(history.entries[1]?.state).toMatchObject({ idx: 1 });
    expect(history.state).toEqual({ idx: 2, key: 'b', usr: null });
    expect(padFeedAfterTouch(store, history, '/cook/c1')).toBeNull();
    expect(history.entries).toHaveLength(3);
    expect(takeExitToFeed(store, { idx: 1 }, -1)).toBe(false);
    expect(takeExitToFeed(store, history.state, -1)).toBe(true);
  });

  it('沒有墊過、已經往前走、記不了：碰畫面不動瀏覽紀錄', () => {
    const history = opened();
    expect(padFeedAfterTouch(memory(), history, '/cook/c1')).toBeNull();
    expect(padFeedAfterTouch(null, history, '/cook/c1')).toBeNull();
    const store = memory();
    rememberFeedBelow(store, null, true);
    history.pushState({ idx: 2, key: 'c' }, '', '/people/p1');
    expect(padFeedAfterTouch(store, history, '/people/p1')).toBeNull();
    expect(history.entries).toHaveLength(3);
  });

  it('沒有 sessionStorage：照常', () => {
    rememberFeedBelow(null, null, true);
    expect(takeExitToFeed(null, { idx: 1 }, -1)).toBe(false);
  });
});
