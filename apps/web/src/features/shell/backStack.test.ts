import { describe, expect, it } from 'vitest';
import { hasInAppBack, needsFeedBelow } from './backStack.ts';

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
