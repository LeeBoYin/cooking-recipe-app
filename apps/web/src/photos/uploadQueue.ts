// 照片上傳：壓縮好的照片先暫存在手機（IndexedDB），上傳成功才刪；關掉 App 再回來會自動續傳（04 ADR-06）。
// 這不是離線模式：暫存只保護「正在送出的內容」，不能在沒網路時瀏覽資料。
// 這裡只傳三個檔案；資料列由呼叫端的儲存動作建立。
import { createStore, del, entries, set } from 'idb-keyval';
import { removeFiles, uploadFile, userPhotoPaths } from '../data/photos.ts';
import { trackError } from '../data/trackError.ts';
import type { ProcessedPhoto } from './process.ts';

type Pending = { id: string; userId: string; ownerId: string; photo: ProcessedPhoto; createdAt: number };

// ownerId：照片屬於哪一筆資料
export type UploadProgress = { ownerId: string; done: number; total: number; failed: boolean };
export type UploadState = ReadonlyMap<string, UploadProgress>;

const store = () => createStore('zhusha-photos', 'pending');
const FILES = 3;
const RETRIES = 3;

let state: UploadState = new Map();
let uploaded: ReadonlySet<string> = new Set();
const stateListeners = new Set<() => void>();
const uploadedListeners = new Set<(p: { id: string; ownerId: string }) => void>();

function setProgress(id: string, p: UploadProgress | null) {
  const next = new Map(state);
  if (p) next.set(id, p);
  else next.delete(id);
  state = next;
  stateListeners.forEach((l) => l());
}

export const subscribeUploads = (l: () => void) => {
  stateListeners.add(l);
  return () => void stateListeners.delete(l);
};
export const getUploadState = (): UploadState => state;
// 這次開啟 App 期間，檔案已經傳完的照片 ID
export const getUploadedPhotoIds = (): ReadonlySet<string> => uploaded;
export const onPhotoUploaded = (l: (p: { id: string; ownerId: string }) => void) => {
  uploadedListeners.add(l);
  return () => void uploadedListeners.delete(l);
};

// 重試也沒用的錯誤（權限、資料不存在、格式不對）：丟掉暫存；網路問題則保留，之後再試
function isPermanent(error: unknown): boolean {
  const e = error as { code?: string; status?: number; statusCode?: string | number } | null;
  const code = e?.code ?? '';
  if (code.startsWith('23') || code === '42501' || code === 'PGRST301') return true;
  const status = Number(e?.status ?? e?.statusCode);
  return status >= 400 && status < 500 && status !== 408 && status !== 429;
}

async function withRetry<T>(fn: () => Promise<T>): Promise<T> {
  let last: unknown;
  for (let i = 0; i < RETRIES; i++) {
    try {
      return await fn();
    } catch (e) {
      last = e;
      if (isPermanent(e)) throw e;
      await new Promise((r) => setTimeout(r, 1000 * 2 ** i));
    }
  }
  throw last;
}

async function send(p: Pending): Promise<void> {
  const paths = userPhotoPaths(p.userId, p.id);
  const progress = (done: number, failed = false) => setProgress(p.id, { ownerId: p.ownerId, done, total: FILES, failed });
  progress(0);
  const files: [string, Blob][] = [
    [paths.thumb, p.photo.blobs.thumb],
    [paths.feed, p.photo.blobs.feed],
    [paths.storage, p.photo.blobs.original],
  ];
  let done = 0;
  try {
    for (const [path, blob] of files) {
      await withRetry(() => uploadFile(path, blob));
      progress(++done);
    }
    await del(p.id, store());
    uploaded = new Set(uploaded).add(p.id);
    setProgress(p.id, null);
    uploadedListeners.forEach((l) => l({ id: p.id, ownerId: p.ownerId }));
  } catch (e) {
    trackError('photo_upload');
    if (isPermanent(e)) {
      // 丟掉暫存，也清掉已經傳上去的檔案
      await del(p.id, store());
      setProgress(p.id, null);
      void removeFiles(Object.values(paths)).catch(() => undefined);
    } else {
      progress(done, true); // 保留暫存，下次打開或網路恢復時再傳
    }
  }
}

// 某筆資料還沒傳完的照片（草稿重新打開時用）：只回畫面要的資料，不含檔案以外的東西
export type PendingPhotoInfo = { id: string; width: number; height: number; takenAt?: string; preview: Blob };

export async function listPendingPhotos(ownerId: string): Promise<PendingPhotoInfo[]> {
  const all = await entries<string, Pending>(store());
  return all
    .map(([, v]) => v)
    .filter((v) => v.ownerId === ownerId)
    .sort((a, b) => a.createdAt - b.createdAt)
    .map((v) => ({ id: v.id, width: v.photo.width, height: v.photo.height, takenAt: v.photo.takenAt, preview: v.photo.blobs.feed }));
}

let flushing: Promise<void> | undefined;

// 把暫存的照片傳完；同時只跑一次
export function flushPendingPhotos(): Promise<void> {
  flushing ??= (async () => {
    try {
      const all = await entries<string, Pending>(store());
      // 認不得的暫存（沒有 ownerId）直接丟掉
      await Promise.all(all.filter(([, v]) => !v.ownerId).map(([key]) => del(key, store())));
      const pending = all.map(([, v]) => v).filter((v) => v.ownerId).sort((a, b) => a.createdAt - b.createdAt);
      for (const p of pending) await send(p);
    } finally {
      flushing = undefined;
    }
  })();
  return flushing;
}

export async function enqueuePhoto(args: { id: string; userId: string; ownerId: string; photo: ProcessedPhoto }): Promise<void> {
  await set(args.id, { ...args, createdAt: Date.now() } satisfies Pending, store());
  setProgress(args.id, { ownerId: args.ownerId, done: 0, total: FILES, failed: false });
  // 如果有一輪正在跑，等它跑完再跑一輪，才會包含新加入的
  void (flushing ?? Promise.resolve()).then(() => flushPendingPhotos());
}

// 網路恢復時續傳
if (typeof window !== 'undefined') window.addEventListener('online', () => void flushPendingPhotos());
