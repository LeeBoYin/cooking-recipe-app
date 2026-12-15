import { QueryClient } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CookExtras } from './cookExtras.ts';

const extrasFixture = (over: Partial<CookExtras> = {}): CookExtras => ({
  authorId: 'u1',
  authorName: '阿美',
  versionId: 'v1',
  sources: [],
  origin: { kind: 'continue', sourceCookId: 's1', visible: true, title: '紅燒肉', authorName: '阿傑' },
  uses: [],
  history: [],
  myWish: null,
  myCooked: null,
  ...over,
});

const mocks = vi.hoisted(() => ({
  getCook: vi.fn(async (id: string) => ({ id })),
  getCookPhotos: vi.fn(async () => []),
  getCookSources: vi.fn(async () => []),
  getCookUses: vi.fn(async () => []),
  getVersionHistory: vi.fn(async () => []),
  getIdentityName: vi.fn(async () => '阿美'),
  getCookExtras: vi.fn(async (): Promise<CookExtras | null> => null),
}));
vi.mock('./cooks.ts', () => mocks);
vi.mock('./account.ts', () => ({ getIdentityName: mocks.getIdentityName }));
vi.mock('./cookExtras.ts', () => ({ getCookExtras: mocks.getCookExtras }));
vi.mock('./myCooked.ts', () => ({ getCookMyCooked: vi.fn(async () => null) }));
vi.mock('./wishes.ts', () => ({ getCookMyWish: vi.fn(async () => null) }));

import {
  cookExtrasQueryOptions,
  cookMyCookedQueryOptions,
  cookMyWishQueryOptions,
  cookOriginQueryOptions,
  cookQueryOptions,
  cookSourcesQueryOptions,
  cookUsesQueryOptions,
  historyQueryOptions,
  identityNameQueryOptions,
  prefetchCook,
  seedCookExtras,
} from './cookQueries.ts';

const newClient = () => new QueryClient({ defaultOptions: { queries: { staleTime: 30_000 } } });
const settle = () => new Promise((r) => setTimeout(r, 0));

describe('prefetchCook', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getCookExtras.mockImplementation(async () => extrasFixture());
  });

  it('紀錄、照片、其餘各讀一次（來源、用了、歷程、作者名字都包在其餘裡，不再各自讀）', async () => {
    const qc = newClient();
    prefetchCook(qc, 'c1');
    await settle();
    expect(mocks.getCook).toHaveBeenCalledTimes(1);
    expect(mocks.getCookPhotos).toHaveBeenCalledTimes(1);
    expect(mocks.getCookExtras).toHaveBeenCalledTimes(1);
    expect(mocks.getCookSources).not.toHaveBeenCalled();
    expect(mocks.getCookUses).not.toHaveBeenCalled();
    expect(mocks.getVersionHistory).not.toHaveBeenCalled();
    expect(mocks.getIdentityName).not.toHaveBeenCalled();
  });

  it('連按、或資料還新時不重複請求', async () => {
    const qc = newClient();
    prefetchCook(qc, 'c1');
    prefetchCook(qc, 'c1'); // 第一批還在途中：接著用同一個請求
    await settle();
    prefetchCook(qc, 'c1'); // 已經到了、還在 staleTime 內
    await settle();
    expect(mocks.getCook).toHaveBeenCalledTimes(1);
    expect(mocks.getCookPhotos).toHaveBeenCalledTimes(1);
    expect(mocks.getCookExtras).toHaveBeenCalledTimes(1);
  });

  it('預讀的資料和畫面用同一個 queryKey，畫面直接拿得到', async () => {
    const qc = newClient();
    prefetchCook(qc, 'c1');
    await settle();
    expect(qc.getQueryData(cookQueryOptions('c1').queryKey)).toEqual({ id: 'c1' });
    expect(qc.getQueryData(['cook-photos', 'c1'])).toEqual([]);
    expect(qc.getQueryData(cookExtrasQueryOptions('c1').queryKey)).toEqual(extrasFixture());
  });

  it('空的 id 不讀', async () => {
    prefetchCook(newClient(), '');
    await settle();
    expect(mocks.getCook).not.toHaveBeenCalled();
    expect(mocks.getCookExtras).not.toHaveBeenCalled();
  });

  it('讀失敗不丟錯', async () => {
    mocks.getCook.mockRejectedValueOnce(new Error('x'));
    mocks.getCookExtras.mockRejectedValueOnce(new Error('x'));
    prefetchCook(newClient(), 'c1');
    await settle();
  });
});

describe('其餘的資料放進各區塊自己的快取', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getCookExtras.mockImplementation(async () =>
      extrasFixture({
        sources: [{ id: 'cs1' } as never],
        uses: [{ source_id: 'u' } as never],
        history: [{ cook_id: 'c1' } as never],
        myWish: { wishId: 'w1', relation: 'same_dish', addedAt: 'x' },
        myCooked: { relation: 'same_dish', lastKind: 'cook', lastId: 'l1', lastOn: '2026-12-01', multiple: false },
      }),
    );
  });

  it('讀回來之後，來源、用了、接著誰做、歷程、作者名字、想做、做過了都在原本的 key 裡', async () => {
    const qc = newClient();
    await qc.fetchQuery(cookExtrasQueryOptions('c1'));
    expect(qc.getQueryData(cookSourcesQueryOptions('c1').queryKey)).toEqual([{ id: 'cs1' }]);
    expect(qc.getQueryData(cookUsesQueryOptions('c1').queryKey)).toEqual([{ source_id: 'u' }]);
    expect(qc.getQueryData(cookOriginQueryOptions('c1').queryKey)).toMatchObject({ sourceCookId: 's1', title: '紅燒肉' });
    expect(qc.getQueryData(historyQueryOptions('v1').queryKey)).toEqual([{ cook_id: 'c1' }]);
    expect(qc.getQueryData(identityNameQueryOptions('u1').queryKey)).toBe('阿美');
    expect(qc.getQueryData(cookMyWishQueryOptions('c1').queryKey)).toMatchObject({ wishId: 'w1' });
    expect(qc.getQueryData(cookMyCookedQueryOptions('c1').queryKey)).toMatchObject({ lastId: 'l1' });
  });

  it('沒有來源時放 null（區塊知道沒有、不再去讀）', async () => {
    mocks.getCookExtras.mockImplementationOnce(async () => extrasFixture({ origin: null }));
    const qc = newClient();
    await qc.fetchQuery(cookExtrasQueryOptions('c1'));
    expect(qc.getQueryData(cookOriginQueryOptions('c1').queryKey)).toBeNull();
    expect(qc.getQueryState(cookOriginQueryOptions('c1').queryKey)?.status).toBe('success');
  });

  it('看不到的紀錄（資料庫回 null）不放任何東西', async () => {
    mocks.getCookExtras.mockImplementationOnce(async () => null);
    const qc = newClient();
    await qc.fetchQuery(cookExtrasQueryOptions('c1'));
    expect(qc.getQueryData(cookSourcesQueryOptions('c1').queryKey)).toBeUndefined();
    expect(qc.getQueryData(cookMyWishQueryOptions('c1').queryKey)).toBeUndefined();
  });

  it('那個 key 在讀的途中已經有更新的資料就不蓋掉', () => {
    const qc = newClient();
    const startedAt = Date.now() - 1000;
    qc.setQueryData(cookMyWishQueryOptions('c1').queryKey, null); // 剛重讀完：現在
    seedCookExtras(qc, 'c1', extrasFixture({ myWish: { wishId: 'old', relation: 'same_dish', addedAt: 'x' } }), startedAt);
    expect(qc.getQueryData(cookMyWishQueryOptions('c1').queryKey)).toBeNull();
    // 比開始讀還早的舊資料會被換掉
    const older = newClient();
    older.setQueryData(cookSourcesQueryOptions('c1').queryKey, [], { updatedAt: startedAt - 5000 });
    seedCookExtras(older, 'c1', extrasFixture({ sources: [{ id: 'new' } as never] }), startedAt);
    expect(older.getQueryData(cookSourcesQueryOptions('c1').queryKey)).toEqual([{ id: 'new' }]);
  });

  it('其餘讀失敗不重試（各區塊自己讀）', async () => {
    mocks.getCookExtras.mockRejectedValueOnce(new Error('x'));
    const qc = newClient();
    await expect(qc.fetchQuery(cookExtrasQueryOptions('c1'))).rejects.toThrow();
    expect(mocks.getCookExtras).toHaveBeenCalledTimes(1);
  });
});

describe('接著誰做：沒放進快取時的舊讀法', () => {
  beforeEach(() => vi.clearAllMocks());
  const run = () => newClient().fetchQuery(cookOriginQueryOptions('c1'));

  it('沒有 continue／adopt 的來源是 null', async () => {
    mocks.getCookSources.mockResolvedValueOnce([{ kind: 'ancestor', source_cook_id: null }] as never);
    expect(await run()).toBeNull();
  });

  it('看得到那一筆與作者名字才算 visible', async () => {
    mocks.getCookSources.mockResolvedValueOnce([{ kind: 'continue', source_cook_id: 's1' }] as never);
    mocks.getCook.mockResolvedValueOnce({ id: 's1', user_id: 'u9', title: '紅燒肉' } as never);
    expect(await run()).toEqual({ kind: 'continue', sourceCookId: 's1', visible: true, title: '紅燒肉', authorName: '阿美' });
  });

  it('看不到那一筆就不是 visible，也沒有菜名', async () => {
    mocks.getCookSources.mockResolvedValueOnce([{ kind: 'adopt', source_cook_id: 's1' }] as never);
    mocks.getCook.mockResolvedValueOnce(null as never);
    expect(await run()).toEqual({ kind: 'adopt', sourceCookId: 's1', visible: false, title: null, authorName: null });
  });
});
