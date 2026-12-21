import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProcessedPhoto } from './process.ts';

// 手機暫存（IndexedDB）用 Map 代替；重新載入模組就像重開 App，暫存還在
const db = vi.hoisted(() => new Map<string, unknown>());
const uploadFile = vi.hoisted(() => vi.fn<(path: string, blob: Blob) => Promise<void>>());
const removeFiles = vi.hoisted(() => vi.fn<(paths: string[]) => Promise<void>>());

// 一個交易裡讀了再寫（setPendingEdits 用）：get 的 onsuccess 在下一個微任務，promisifyRequest 等交易結束（下一個工作）
const fakeStore = (_mode: string, run: (s: unknown) => unknown) =>
  run({
    get: (k: string) => {
      const req: { result: unknown; onsuccess?: () => void } = { result: db.get(k) };
      queueMicrotask(() => req.onsuccess?.());
      return req;
    },
    put: (v: unknown, k: string) => void db.set(k, v),
    transaction: {},
  });
vi.mock('idb-keyval', () => ({
  createStore: () => fakeStore,
  promisifyRequest: () => new Promise<void>((resolve) => setTimeout(resolve, 0)),
  set: async (k: string, v: unknown) => void db.set(k, v),
  del: async (k: string) => void db.delete(k),
  delMany: async (keys: string[]) => keys.forEach((k) => db.delete(k)),
  entries: async () => [...db.entries()],
  update: async (k: string, fn: (old: unknown) => unknown) => void db.set(k, fn(db.get(k))),
}));
vi.mock('../data/photos.ts', () => ({
  uploadFile,
  removeFiles,
  userPhotoPaths: (u: string, id: string) => ({ storage: `${u}/${id}`, feed: `${u}/${id}_feed`, thumb: `${u}/${id}_thumb` }),
}));
vi.mock('../data/trackError.ts', () => ({ trackError: () => undefined }));

const blob = new Blob(['x']);
const photo: ProcessedPhoto = { width: 4, height: 3, blobs: { original: blob, feed: blob, thumb: blob } };

async function openApp() {
  vi.resetModules();
  return import('./uploadQueue.ts');
}
type Queue = Awaited<ReturnType<typeof openApp>>;

async function upload(q: Queue, keep: boolean) {
  await q.enqueuePhoto({ id: 'p1', userId: 'u', ownerId: 'cook', photo, keep });
  await q.flushPendingPhotos();
}

const forbidden = Object.assign(new Error('forbidden'), { status: 403 });

beforeEach(() => {
  db.clear();
  uploadFile.mockReset().mockResolvedValue(undefined);
  removeFiles.mockReset().mockResolvedValue(undefined);
});

describe('草稿的照片暫存', () => {
  it('傳完還留著，同一次開啟不重傳；資料列建好才刪', async () => {
    const q = await openApp();
    await upload(q, true);
    expect((await q.listPendingPhotos('cook')).map((p) => p.id)).toEqual(['p1']);
    expect(q.getUploadedPhotoIds().has('p1')).toBe(true);
    await q.flushPendingPhotos();
    expect(uploadFile).toHaveBeenCalledTimes(3);

    await q.settlePhotos(['p1']);
    expect(await q.listPendingPhotos('cook')).toEqual([]);
  });

  it('重開 App 會再傳一次（檔案可能已經被掃掉）', async () => {
    await upload(await openApp(), true);
    const q = await openApp();
    await q.flushPendingPhotos();
    expect(uploadFile).toHaveBeenCalledTimes(6);
    expect(q.getUploadedPhotoIds().has('p1')).toBe(true);
  });

  it('傳完過的續傳失敗不刪檔案（資料列可能已經建好）', async () => {
    await upload(await openApp(), true);
    uploadFile.mockRejectedValue(forbidden);
    const q = await openApp();
    await q.flushPendingPhotos();
    expect(removeFiles).not.toHaveBeenCalled();
    expect(await q.listPendingPhotos('cook')).toHaveLength(1);
  });

  it('從來沒傳完、重試也沒用的：丟掉暫存和傳上去的檔案', async () => {
    uploadFile.mockRejectedValue(forbidden);
    const q = await openApp();
    await upload(q, true);
    expect(removeFiles).toHaveBeenCalledTimes(1);
    expect(db.size).toBe(0);
  });

  it('拿掉的不列出、不重傳，復原後回來', async () => {
    await upload(await openApp(), true);
    const q = await openApp();
    await q.dropPendingPhoto('p1');
    await q.flushPendingPhotos();
    expect(uploadFile).toHaveBeenCalledTimes(3);
    expect(await q.listPendingPhotos('cook')).toEqual([]);

    await q.restorePendingPhoto('p1');
    expect(await q.listPendingPhotos('cook')).toHaveLength(1);
  });

  it('傳到一半草稿丟掉了，不會寫回暫存', async () => {
    const q = await openApp();
    uploadFile.mockImplementation(async () => q.forgetPendingPhotos('cook'));
    await upload(q, true);
    expect(db.size).toBe(0);
  });

  it('放超過 30 天的丟掉', async () => {
    const q = await openApp();
    await upload(q, true);
    vi.useFakeTimers({ now: Date.now() + 31 * 24 * 60 * 60 * 1000 });
    await q.flushPendingPhotos();
    vi.useRealTimers();
    expect(db.size).toBe(0);
  });
});

describe('草稿照片的編輯（裁切）', () => {
  const edit = { schemaVersion: 1 as const, filter: 'original' as const, strength: 50, crop: { cx: 0.3, cy: 0.5, zoom: 2 } };

  it('還沒有資料列時記在暫存，重新打開帶回來；null 是清掉', async () => {
    const q = await openApp();
    await q.enqueuePhoto({ id: 'p1', userId: 'u', ownerId: 'cook', photo, keep: true });
    expect((await q.listPendingPhotos('cook'))[0]?.edit).toBeUndefined();

    await q.setPendingEdits(new Map([['p1', edit]]));
    const again = await openApp();
    expect((await again.listPendingPhotos('cook'))[0]?.edit).toEqual(edit);

    await again.setPendingEdits(new Map([['p1', null]]));
    expect((await again.listPendingPhotos('cook'))[0]?.edit).toBeNull();
  });

  it('調色（濾鏡與強度）加裁切一起記進暫存，重開 App 還在；選回原圖就清掉', async () => {
    const colored = { schemaVersion: 1 as const, filter: 'warm' as const, strength: 70, crop: { cx: 0.3, cy: 0.5, zoom: 1.5 } };
    const q = await openApp();
    await q.enqueuePhoto({ id: 'p1', userId: 'u', ownerId: 'cook', photo, keep: true });
    await q.setPendingEdits(new Map([['p1', colored]]));
    const again = await openApp();
    expect((await again.listPendingPhotos('cook'))[0]?.edit).toEqual(colored);
    await again.setPendingEdits(new Map([['p1', null]]));
    expect((await again.listPendingPhotos('cook'))[0]?.edit).toBeNull();
  });

  it('暫存已經不在（草稿丟掉、資料列建好刪掉）時，不會把它寫回來', async () => {
    const q = await openApp();
    await q.enqueuePhoto({ id: 'p1', userId: 'u', ownerId: 'cook', photo, keep: true });
    await q.settlePhotos(['p1']);
    await q.setPendingEdits(new Map([['p1', edit]]));
    expect(db.size).toBe(0);
  });

  it('舊的暫存（沒有 edit 欄位）照常能用，傳完也不會被編輯蓋掉', async () => {
    db.set('old', { id: 'old', userId: 'u', ownerId: 'cook', photo, createdAt: 1, keep: true });
    const q = await openApp();
    await q.flushPendingPhotos();
    const [p] = await q.listPendingPhotos('cook');
    expect(p?.id).toBe('old');
    expect(p?.edit).toBeUndefined();
  });

  it('傳完（sent）之後記下的編輯還在', async () => {
    const q = await openApp();
    await upload(q, true);
    await q.setPendingEdits(new Map([['p1', edit]]));
    expect((await q.listPendingPhotos('cook'))[0]?.edit).toEqual(edit);
  });
});

describe('編輯頁的照片暫存', () => {
  it('傳完就刪', async () => {
    const q = await openApp();
    await upload(q, false);
    expect(db.size).toBe(0);
  });
});
