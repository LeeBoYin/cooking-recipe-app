import { QueryClient } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getCook: vi.fn(async (id: string) => ({ id })),
  getCookPhotos: vi.fn(async () => []),
  getCookSources: vi.fn(async () => []),
  getCookUses: vi.fn(async () => []),
  getIdentityName: vi.fn(async () => '阿美'),
}));
vi.mock('./cooks.ts', () => mocks);
vi.mock('./account.ts', () => ({ getIdentityName: mocks.getIdentityName }));

import { cookQueryOptions, prefetchCook } from './cookQueries.ts';

const newClient = () => new QueryClient({ defaultOptions: { queries: { staleTime: 30_000 } } });
const settle = () => new Promise((r) => setTimeout(r, 0));

describe('prefetchCook', () => {
  beforeEach(() => vi.clearAllMocks());

  it('紀錄、照片、來源、用了各讀一次，作者名字另外讀', async () => {
    const qc = newClient();
    prefetchCook(qc, 'c1', 'u1');
    await settle();
    expect(mocks.getCook).toHaveBeenCalledTimes(1);
    expect(mocks.getCookPhotos).toHaveBeenCalledTimes(1);
    expect(mocks.getCookSources).toHaveBeenCalledTimes(1);
    expect(mocks.getCookUses).toHaveBeenCalledTimes(1);
    expect(mocks.getIdentityName).toHaveBeenCalledTimes(1);
  });

  it('沒給作者就不讀名字（自己的紀錄）', async () => {
    prefetchCook(newClient(), 'c1');
    await settle();
    expect(mocks.getIdentityName).not.toHaveBeenCalled();
  });

  it('連按、或資料還新時不重複請求', async () => {
    const qc = newClient();
    prefetchCook(qc, 'c1', 'u1');
    prefetchCook(qc, 'c1', 'u1'); // 第一批還在途中：接著用同一個請求
    await settle();
    prefetchCook(qc, 'c1', 'u1'); // 已經到了、還在 staleTime 內
    await settle();
    expect(mocks.getCook).toHaveBeenCalledTimes(1);
    expect(mocks.getCookPhotos).toHaveBeenCalledTimes(1);
  });

  it('預讀的資料和畫面用同一個 queryKey，畫面直接拿得到', async () => {
    const qc = newClient();
    prefetchCook(qc, 'c1');
    await settle();
    expect(qc.getQueryData(cookQueryOptions('c1').queryKey)).toEqual({ id: 'c1' });
    expect(qc.getQueryData(['cook-photos', 'c1'])).toEqual([]);
  });

  it('空的 id 不讀', async () => {
    prefetchCook(newClient(), '');
    await settle();
    expect(mocks.getCook).not.toHaveBeenCalled();
  });

  it('讀失敗不丟錯', async () => {
    mocks.getCook.mockRejectedValueOnce(new Error('x'));
    prefetchCook(newClient(), 'c1');
    await settle();
  });
});
