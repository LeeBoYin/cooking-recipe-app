import { QueryClient, QueryObserver, focusManager } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';
import { emptySocial, fillSocial, type PostSocial } from '../../data/social.ts';
import { feedSocialQueryOptions, isFeedCardSocial, primeSocial, socialKey, socialQueryOptions } from './socialQueries.ts';

const social = (commentCount: number): PostSocial => ({
  reactions: [{ kind: 'yummy', count: 2, mine: true }],
  reactorCount: 2,
  commentCount,
  previewComments: [],
});

describe('fillSocial', () => {
  it('每一則都有值：資料庫沒回的當成沒有互動，和單張讀取的空值一樣', () => {
    const out = fillSocial(['a', 'b'], { a: social(3) });
    expect(out.a).toEqual(social(3));
    expect(out.b).toEqual(emptySocial());
  });
  it('只放要的那幾則，多回的不收', () => {
    expect(Object.keys(fillSocial(['a'], { a: social(1), z: social(9) }))).toEqual(['a']);
  });
});

describe('primeSocial', () => {
  it('一次讀整頁，放進每張卡片原本的快取（key 與單張讀取相同）；重複的 id 只讀一次', async () => {
    const queryClient = new QueryClient();
    const load = vi.fn().mockResolvedValue({ a: social(3) });
    expect(await primeSocial(queryClient, ['a', 'b', 'a'], load)).toBe(true);
    expect(load).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledWith(['a', 'b']);
    expect(queryClient.getQueryData(socialKey('a'))).toEqual(social(3));
    expect(queryClient.getQueryData(socialKey('b'))).toEqual(emptySocial());
  });
  it('沒有動態時不呼叫資料庫', async () => {
    const load = vi.fn();
    expect(await primeSocial(new QueryClient(), [], load)).toBe(true);
    expect(load).not.toHaveBeenCalled();
  });
  it('讀失敗不擋整頁：回 false、快取不放東西，卡片自己讀', async () => {
    const queryClient = new QueryClient();
    expect(await primeSocial(queryClient, ['a'], vi.fn().mockRejectedValue(new Error('boom')))).toBe(false);
    expect(queryClient.getQueryData(socialKey('a'))).toBeUndefined();
  });
  it('新讀到的蓋過舊的（下拉重新整理）', async () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(socialKey('a'), social(1));
    await primeSocial(queryClient, ['a'], vi.fn().mockResolvedValue({ a: social(5) }));
    expect(queryClient.getQueryData<PostSocial>(socialKey('a'))?.commentCount).toBe(5);
  });
  it('讀的期間剛按過反應的那則跳過，不蓋回按之前的；其他照樣更新', async () => {
    vi.useFakeTimers();
    const queryClient = new QueryClient();
    for (const id of ['a', 'b']) queryClient.setQueryData(socialKey(id), social(1));
    const load = vi.fn(async () => {
      vi.advanceTimersByTime(50);
      queryClient.setQueryData(socialKey('a'), social(2));
      return { a: social(1), b: social(7) };
    });
    await primeSocial(queryClient, ['a', 'b'], load);
    expect(queryClient.getQueryData<PostSocial>(socialKey('a'))?.commentCount).toBe(2);
    expect(queryClient.getQueryData<PostSocial>(socialKey('b'))?.commentCount).toBe(7);
    vi.useRealTimers();
  });
});

// 放進一筆已經過了 30 秒的快取，掛上一個觀察者，再模擬回到 App；回傳單張讀取被叫了幾次
async function refetchesWhenStale(options: ReturnType<typeof socialQueryOptions>) {
  const queryClient = new QueryClient();
  const queryFn = vi.fn().mockResolvedValue(social(9));
  queryClient.setQueryData(socialKey('a'), social(1), { updatedAt: Date.now() - 31_000 });
  const observer = new QueryObserver(queryClient, { ...options, queryFn });
  const unsubscribe = observer.subscribe(() => undefined);
  focusManager.setFocused(false);
  focusManager.setFocused(true);
  await new Promise((r) => setTimeout(r, 0));
  unsubscribe();
  focusManager.setFocused(undefined);
  return queryFn.mock.calls.length;
}

describe('feedSocialQueryOptions', () => {
  it('動態卡片：快取舊了也不因為掛上或回到 App 各自重讀（交給動態整批更新）', async () => {
    expect(await refetchesWhenStale(feedSocialQueryOptions('a'))).toBe(0);
  });
  it('單一動態頁照舊：快取舊了掛上或回到 App 會重讀', async () => {
    expect(await refetchesWhenStale(socialQueryOptions('a'))).toBeGreaterThan(0);
  });
  it('快取沒有資料時（批次讀失敗）動態卡片照樣自己讀', async () => {
    const queryClient = new QueryClient();
    const queryFn = vi.fn().mockResolvedValue(social(2));
    const observer = new QueryObserver(queryClient, { ...feedSocialQueryOptions('a'), queryFn });
    const unsubscribe = observer.subscribe(() => undefined);
    await vi.waitFor(() => expect(queryFn).toHaveBeenCalledTimes(1));
    unsubscribe();
  });
  it('按反應或留言後的 invalidate 照舊重讀', async () => {
    const queryClient = new QueryClient();
    const queryFn = vi.fn().mockResolvedValue(social(2));
    queryClient.setQueryData(socialKey('a'), social(1));
    const observer = new QueryObserver(queryClient, { ...feedSocialQueryOptions('a'), queryFn });
    const unsubscribe = observer.subscribe(() => undefined);
    await queryClient.invalidateQueries({ queryKey: socialKey('a') });
    expect(queryFn).toHaveBeenCalledTimes(1);
    unsubscribe();
  });
});

// 下拉重新整理（或在頂端再點一次分頁）用的篩選：只掛在動態卡片上的反應快取不各自重讀
describe('isFeedCardSocial', () => {
  function watch(queryClient: QueryClient, options: ReturnType<typeof socialQueryOptions>, queryFn: () => Promise<PostSocial>) {
    const observer = new QueryObserver(queryClient, { ...options, queryFn });
    return observer.subscribe(() => undefined);
  }
  const queryOf = (queryClient: QueryClient, id: string) => queryClient.getQueryCache().find({ queryKey: socialKey(id) })!;

  it('只有動態卡片在看的那則跳過；單一動態頁也在看、或只有單一動態頁在看的照舊重讀', async () => {
    const queryClient = new QueryClient();
    const feedOnly = vi.fn().mockResolvedValue(social(1));
    const both = vi.fn().mockResolvedValue(social(1));
    const pageOnly = vi.fn().mockResolvedValue(social(1));
    for (const id of ['a', 'b', 'c']) queryClient.setQueryData(socialKey(id), social(0));
    const offs = [
      watch(queryClient, feedSocialQueryOptions('a'), feedOnly),
      watch(queryClient, feedSocialQueryOptions('b'), both),
      watch(queryClient, socialQueryOptions('b'), both),
      watch(queryClient, socialQueryOptions('c'), pageOnly),
    ];
    expect(isFeedCardSocial(queryOf(queryClient, 'a'))).toBe(true);
    expect(isFeedCardSocial(queryOf(queryClient, 'b'))).toBe(false);
    expect(isFeedCardSocial(queryOf(queryClient, 'c'))).toBe(false);

    await queryClient.refetchQueries({ type: 'active', predicate: (q) => !isFeedCardSocial(q) });
    expect(feedOnly).not.toHaveBeenCalled();
    expect(both).toHaveBeenCalledTimes(1);
    expect(pageOnly).toHaveBeenCalledTimes(1);
    offs.forEach((off) => off());
  });

  it('別的資料、沒有人在看的快取都不算', () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(['published-cooks', 'feed'], []);
    queryClient.setQueryData(socialKey('z'), social(0));
    expect(isFeedCardSocial(queryClient.getQueryCache().find({ queryKey: ['published-cooks', 'feed'] })!)).toBe(false);
    expect(isFeedCardSocial(queryOf(queryClient, 'z'))).toBe(false);
  });
});
