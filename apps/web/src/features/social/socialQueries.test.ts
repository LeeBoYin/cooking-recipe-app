import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';
import { emptySocial, fillSocial, type PostSocial } from '../../data/social.ts';
import { primeSocial, socialKey } from './socialQueries.ts';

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
});
