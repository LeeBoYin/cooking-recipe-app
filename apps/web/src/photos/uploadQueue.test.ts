import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProcessedPhoto } from './process.ts';

// 手機暫存（IndexedDB）用 Map 代替；重新載入模組就像重開 App，暫存還在
const db = vi.hoisted(() => new Map<string, unknown>());
const uploadFile = vi.hoisted(() => vi.fn<(path: string, blob: Blob) => Promise<void>>());
const removeFiles = vi.hoisted(() => vi.fn<(paths: string[]) => Promise<void>>());

vi.mock('idb-keyval', () => ({
  createStore: () => undefined,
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

describe('編輯頁的照片暫存', () => {
  it('傳完就刪', async () => {
    const q = await openApp();
    await upload(q, false);
    expect(db.size).toBe(0);
  });
});
