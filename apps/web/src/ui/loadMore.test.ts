import { describe, expect, it } from 'vitest';
import { shouldLoadMore } from './loadMore.ts';

const base = { hasNextPage: true, isFetchingNextPage: false, isFetchNextPageError: false };

describe('shouldLoadMore', () => {
  it('有下一頁、沒在載入、沒出錯：載入', () => {
    expect(shouldLoadMore(base)).toBe(true);
  });
  it('沒有下一頁：不載入', () => {
    expect(shouldLoadMore({ ...base, hasNextPage: false })).toBe(false);
  });
  it('正在載入：不重複載入', () => {
    expect(shouldLoadMore({ ...base, isFetchingNextPage: true })).toBe(false);
  });
  it('上一次載入失敗：不自動重試', () => {
    expect(shouldLoadMore({ ...base, isFetchNextPageError: true })).toBe(false);
  });
});
