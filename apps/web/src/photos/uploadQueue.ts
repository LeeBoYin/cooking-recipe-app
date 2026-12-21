// 照片上傳：壓縮好的照片先暫存在手機（IndexedDB），關掉 App 再回來會自動續傳（04 ADR-06）。
// 草稿的照片（keep）要等資料列建好才刪暫存：傳完時畫面可能已經離開，下次打開草稿才掛得回去。
// 這不是離線模式：暫存只保護「正在送出的內容」，不能在沒網路時瀏覽資料。
// 這裡只傳三個檔案；資料列由呼叫端的儲存動作建立。
import { createStore, del, delMany, entries, promisifyRequest, set, update } from 'idb-keyval';
import type { PhotoEdit } from '../data/cooks.ts';
import { removeFiles, uploadFile, userPhotoPaths } from '../data/photos.ts';
import { trackError } from '../data/trackError.ts';
import type { ProcessedPhoto } from './process.ts';

type Pending = {
  id: string;
  userId: string;
  ownerId: string;
  photo: ProcessedPhoto;
  createdAt: number;
  keep?: boolean; // 草稿的照片
  sent?: boolean; // 傳完過一次：資料列可能已經建好，之後續傳失敗也不能刪檔案
  dropped?: boolean; // 從畫面拿掉了（還可以復原）
  edit?: PhotoEdit | null; // 還沒有資料列時，編輯（裁切的位置）先記在這裡；舊的暫存沒有這個欄位
};

// ownerId：照片屬於哪一筆資料
export type UploadProgress = { ownerId: string; done: number; total: number; failed: boolean };
export type UploadState = ReadonlyMap<string, UploadProgress>;

const store = () => createStore('zhusha-photos', 'pending');
const FILES = 3;
const RETRIES = 3;
// 傳完或拿掉之後一直沒有用到的暫存（例如草稿沒存起來就關掉 App），留這麼久就丟掉
const KEEP_MS = 30 * 24 * 60 * 60 * 1000;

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

// 等某張照片的檔案傳完（發佈與儲存時用）。傳不成功（重試都失敗、或被丟掉了）就丟錯；signal 中止丟 AbortError
export function waitForUpload(id: string, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    let off = () => {};
    const finish = (fn: () => void) => {
      off();
      signal?.removeEventListener('abort', onAbort);
      fn();
    };
    const onAbort = () => finish(() => reject(new DOMException('aborted', 'AbortError')));
    const check = () => {
      if (uploaded.has(id)) return finish(resolve);
      const progress = state.get(id);
      // 沒有進度也沒在續傳：不會再傳了
      if (progress?.failed || (!progress && !flushing)) finish(() => reject(new Error('upload_failed')));
    };
    if (signal?.aborted) return onAbort();
    signal?.addEventListener('abort', onAbort);
    off = subscribeUploads(check);
    check();
  });
}

// 重試也沒用的錯誤（權限、資料不存在、格式不對）：丟掉暫存；網路問題則保留，之後再試
function isPermanent(error: unknown): boolean {
  const e = error as { code?: string; status?: number; statusCode?: string | number } | null;
  const code = e?.code ?? '';
  if (code.startsWith('23') || code === '42501' || code === 'PGRST301') return true;
  const status = Number(e?.status ?? e?.statusCode);
  return status >= 400 && status < 500 && status !== 408 && status !== 429;
}

export async function withRetry<T>(fn: () => Promise<T>): Promise<T> {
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

// 只改還在的暫存：草稿丟掉之後，才傳完的照片不能把它寫回來
async function patch(id: string, change: Partial<Pending>): Promise<void> {
  let gone = false;
  await update<Pending | undefined>(id, (old) => {
    gone = !old;
    return old && { ...old, ...change };
  }, store());
  if (gone) await del(id, store());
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
    if (p.keep) await patch(p.id, { sent: true });
    else await del(p.id, store());
    uploaded = new Set(uploaded).add(p.id);
    setProgress(p.id, null);
    uploadedListeners.forEach((l) => l({ id: p.id, ownerId: p.ownerId }));
  } catch (e) {
    trackError('photo_upload');
    if (isPermanent(e) && !p.sent) {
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
export type PendingPhotoInfo = {
  id: string;
  width: number;
  height: number;
  takenAt?: string;
  preview: Blob;
  original: Blob;
  edit: unknown; // 暫存裡記的編輯（沒有、或舊的暫存是 undefined），要用 parseEdit 檢查
};

export async function listPendingPhotos(ownerId: string): Promise<PendingPhotoInfo[]> {
  const all = await entries<string, Pending>(store());
  return all
    .map(([, v]) => v)
    .filter((v) => v?.ownerId === ownerId && !v.dropped)
    .sort((a, b) => a.createdAt - b.createdAt)
    .map((v) => ({ id: v.id, width: v.photo.width, height: v.photo.height, takenAt: v.photo.takenAt, preview: v.photo.blobs.feed, original: v.photo.blobs.original, edit: v.edit }));
}

let flushing: Promise<void> | undefined;

// 把暫存的照片傳完；同時只跑一次
export function flushPendingPhotos(): Promise<void> {
  // 重試一開始就不算失敗：讀暫存要一點時間，這段時間等傳完的人（waitForUpload）不能看到舊的失敗狀態就放棄
  const retrying = new Set<string>();
  if (!flushing) {
    for (const [id, p] of state) {
      if (!p.failed) continue;
      retrying.add(id);
      setProgress(id, { ...p, done: 0, failed: false });
    }
  }
  flushing ??= (async () => {
    try {
      const all = await entries<string, Pending>(store());
      const stale = (v: Pending) => (v.sent || v.dropped) && Date.now() - v.createdAt > KEEP_MS;
      // 認不得的（沒有 ownerId）和放太久的直接丟掉
      await delMany(all.filter(([, v]) => !v?.ownerId || stale(v)).map(([key]) => key), store());
      // 這次開啟 App 已經傳過的不重傳；上次傳完但還沒建資料列的會再傳一次（檔案可能已經被孤兒掃描清掉）
      const pending = all
        .map(([, v]) => v)
        .filter((v) => v?.ownerId && !stale(v) && !v.dropped && !uploaded.has(v.id))
        .sort((a, b) => a.createdAt - b.createdAt);
      // 排隊中的也算上傳中，畫面才不會顯示成失敗
      for (const p of pending) setProgress(p.id, { ownerId: p.ownerId, done: 0, total: FILES, failed: false });
      // 上面先當成重試中、但暫存已經不在的（被丟掉了）：不會再傳，不能一直顯示上傳中
      const queued = new Set(pending.map((p) => p.id));
      for (const id of retrying) if (!queued.has(id) && !uploaded.has(id)) setProgress(id, null);
      for (const p of pending) await send(p);
    } finally {
      flushing = undefined;
      // 等傳完的人（waitForUpload）要知道這一輪結束了
      stateListeners.forEach((l) => l());
    }
  })();
  return flushing;
}

// 如果有一輪正在跑，等它跑完再跑一輪，才會包含新加入的
function flushAgain() {
  void (flushing ?? Promise.resolve()).then(() => flushPendingPhotos());
}

// 資料列已經建好：暫存可以刪了
export const settlePhotos = (ids: string[]): Promise<void> => delMany(ids, store());

// 草稿發佈或丟掉了：它的暫存全部刪掉
export async function forgetPendingPhotos(ownerId: string): Promise<void> {
  const all = await entries<string, Pending>(store());
  await delMany(all.filter(([, v]) => v?.ownerId === ownerId).map(([key]) => key), store());
}

// 照片還沒有資料列：編輯（null 是回到沒編輯過）先記在暫存，離開再回來才掛得回去。
// 一個交易裡讀了再寫、只改還在的暫存：已經丟掉、或資料列建好刪掉的，不會被寫回來
export function setPendingEdits(changes: ReadonlyMap<string, PhotoEdit | null>): Promise<void> {
  return Promise.all(
    [...changes].map(([id, edit]) =>
      store()('readwrite', (s) => {
        const req = s.get(id);
        req.onsuccess = () => {
          const old = req.result as Pending | undefined;
          if (old) s.put({ ...old, edit }, id);
        };
        return promisifyRequest(s.transaction);
      }),
    ),
  ).then(() => undefined);
}

// 草稿裡拿掉、復原一張還沒建資料列的照片
export const dropPendingPhoto = (id: string): Promise<void> => patch(id, { dropped: true });

export async function restorePendingPhoto(id: string): Promise<void> {
  await patch(id, { dropped: false });
  flushAgain();
}

export async function enqueuePhoto(args: { id: string; userId: string; ownerId: string; photo: ProcessedPhoto; keep?: boolean }): Promise<void> {
  await set(args.id, { ...args, createdAt: Date.now() } satisfies Pending, store());
  setProgress(args.id, { ownerId: args.ownerId, done: 0, total: FILES, failed: false });
  flushAgain();
}

// 網路恢復時續傳
if (typeof window !== 'undefined') window.addEventListener('online', () => void flushPendingPhotos());
