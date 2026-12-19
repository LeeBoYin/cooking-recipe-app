import { QueryClient, QueryObserver, type InfiniteData } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import type { FeedItem, FeedPage } from '../../data/feed.ts';
import { isStaleFeed, joinPages, mergeLastFeed, needsNextPage, replaceLastFeed } from './lastFeed.ts';

// 編號就是發佈的先後：p9 最新
const item = (n: number, authorName = '阿美'): FeedItem =>
  ({ kind: 'member_joined', postId: `p${n}`, authorId: 'u', authorName, publishedAt: `2026-12-0${n}T00:00:00Z`, inviterId: 'i', inviterName: '', relation: 'friend' }) as FeedItem;
const page = (ns: number[], next: number | null = null, name?: string): FeedPage => ({
  items: ns.map((n) => item(n, name)),
  next: next === null ? null : { publishedAt: item(next).publishedAt, id: `p${next}` },
  avatars: {},
});
const last = (...ns: number[]): FeedPage => ({ ...page(ns), last: 'shown' });
const ids = (p: FeedPage) => p.items.map((i) => i.postId);

describe('mergeLastFeed', () => {
  it('已有的就地更新，順序照上次的', () => {
    const merged = mergeLastFeed(last(5, 7, 6), page([7, 6, 5], null, '改名了'));
    expect(ids(merged)).toEqual(['p5', 'p7', 'p6']);
    expect(merged.items.every((i) => i.authorName === '改名了')).toBe(true);
    expect(merged).toMatchObject({ last: 'merged' });
    expect(merged.held).toBeUndefined();
  });
  it('看不到的拿掉', () => {
    expect(ids(mergeLastFeed(last(7, 6, 5), page([7, 5])))).toEqual(['p7', 'p5']);
  });
  it('新的不插進來，記下有還沒放的；夾在中間、剛變成看得到的也一樣', () => {
    const newer = mergeLastFeed(last(7, 5), page([8, 7, 5]));
    expect(ids(newer)).toEqual(['p7', 'p5']);
    expect(newer.held).toBe(true);
    const between = mergeLastFeed(last(7, 5), page([7, 6, 5]));
    expect(ids(between)).toEqual(['p7', 'p5']);
    expect(between.held).toBe(true);
  });
  it('比上次最舊的還舊：接在最下面，不算新的', () => {
    const merged = mergeLastFeed(last(7, 6, 5), page([7, 5, 4, 3], 3));
    expect(ids(merged)).toEqual(['p7', 'p5', 'p4', 'p3']);
    expect(merged.held).toBeUndefined();
    expect(merged.next?.id).toBe('p3');
  });
  it('上次的全部看不到了：直接用新的', () => {
    const fresh = page([9, 8]);
    expect(mergeLastFeed(last(2, 1), fresh)).toBe(fresh);
  });
});

describe('needsNextPage', () => {
  it('上次的卡片比這一頁最舊的還舊，而且還有下一頁，才要再讀', () => {
    expect(needsNextPage(last(6, 5), page([9, 8, 7], 7))).toBe(true);
    expect(needsNextPage(last(8, 7), page([9, 8, 7], 7))).toBe(false);
    expect(needsNextPage(last(6, 5), page([9, 8, 7]))).toBe(false);
  });
  it('兩頁接起來：游標用後面那一頁的', () => {
    const joined = joinPages(page([9, 8], 8), page([7, 6], 6));
    expect(ids(joined)).toEqual(['p9', 'p8', 'p7', 'p6']);
    expect(joined.next?.id).toBe('p6');
  });
});

describe('replaceLastFeed', () => {
  it('下一次重讀整份換掉；還是上次畫面的標成 replace', () => {
    const qc = new QueryClient();
    const a = ['published-cooks', 'feed', 'a'];
    const b = ['published-cooks', 'feed', 'b'];
    qc.setQueryData(a, { pages: [last(1)], pageParams: [null] });
    qc.setQueryData(b, { pages: [page([1])], pageParams: [null] });
    // 畫面上正在用的
    for (const queryKey of [a, b]) new QueryObserver(qc, { queryKey, staleTime: Infinity, queryFn: () => qc.getQueryData(queryKey) }).subscribe(() => undefined);
    const hidden = ['published-cooks', 'feed', 'hidden'];
    qc.setQueryData(hidden, { pages: [page([1])], pageParams: [null] });
    replaceLastFeed(qc);
    const first = (key: string[]) => qc.getQueryData<InfiniteData<FeedPage>>(key)?.pages[0];
    expect(first(a)?.last).toBe('replace');
    expect(isStaleFeed(first(a))).toBe(true);
    expect(isStaleFeed(first(b))).toBe(false);
    expect(first(b)?.replace).toBe(true);
    expect(first(hidden)?.replace).toBeUndefined();
  });
});
