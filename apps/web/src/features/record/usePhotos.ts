// 一筆草稿的照片：選好就在手機轉檔、排進上傳佇列（傳完的才會寫進 save_cook 的 p_photos）。
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { newId } from '@zhusha/core';
import type { Json } from '@zhusha/shared-types';
import { currentUserId } from '../../data/account.ts';
import type { CookPhoto, PhotoEdit } from '../../data/cooks.ts';
import { signPhotoUrls } from '../../data/photos.ts';
import { preloadWebpEncoder } from '../../photos/encode.ts';
import { parseEdit } from '../../photos/photoEdit.ts';
import { processPhoto } from '../../photos/process.ts';
import {
  dropPendingPhoto,
  enqueuePhoto,
  flushPendingPhotos,
  forgetPendingPhotos,
  getUploadedPhotoIds,
  getUploadState,
  listPendingPhotos,
  onPhotoUploaded,
  restorePendingPhoto,
  setPendingEdits,
  settlePhotos,
  subscribeUploads,
  waitForUpload,
} from '../../photos/uploadQueue.ts';
import { movePhoto, takePicked } from './model.ts';

export type PhotoItem = {
  id: string;
  width: number;
  height: number;
  takenAt?: string | null;
  caption?: string | null;
  src: string; // 畫面上顯示的圖
  origin: 'local' | 'remote';
  processed: boolean; // local：已轉檔並排進佇列
  storagePath?: string; // remote：原圖的檔案路徑（草稿最大 3200px、已發佈 1600px），輸出時下載
  // 還沒套用的編輯（裁切的位置）；沒編輯過是 null。草稿隨 save_cook 存起來，發佈與儲存時才套用
  edit: PhotoEdit | null;
};
export type PhotoStatus = 'processing' | 'uploading' | 'failed' | 'ready';

// keepUntilSaved：草稿用。傳完的照片暫存留著，資料列建好（settle）才刪，中途離開畫面也掛得回去
export function usePhotos(cookId: string, onError: (kind: 'overflow' | 'processFailed') => void, keepUntilSaved = false) {
  const [items, setItems] = useState<PhotoItem[]>([]);
  const [removed, setRemoved] = useState<{ item: PhotoItem; index: number } | null>(null);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const urls = useRef(new Set<string>());
  const queue = useRef<Promise<void>>(Promise.resolve());
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  // 轉檔中就被拿掉、或整篇丟掉了：排進佇列時要照著處理
  const dropped = useRef(new Set<string>());
  const forgotten = useRef(false);
  // 這次開啟期間手機上有的原圖（最大 3200px）：輸出時直接用，不用再下載
  const originals = useRef(new Map<string, Blob>());
  // 等照片轉好的人（發佈與儲存時）
  const processedListeners = useRef(new Set<() => void>());

  // 上傳進度（模組層的外部狀態）；傳完時重新算一次
  useSyncExternalStore(subscribeUploads, getUploadState);
  const uploads = getUploadState();
  const uploaded = getUploadedPhotoIds();

  const blobUrl = useCallback((blob: Blob) => {
    const url = URL.createObjectURL(blob);
    urls.current.add(url);
    return url;
  }, []);
  // 真的離開畫面才釋放（開發模式的 StrictMode 會先卸載再掛載一次，那時不能釋放）
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    const all = urls.current;
    return () => {
      alive.current = false;
      window.setTimeout(() => {
        if (!alive.current) all.forEach((u) => URL.revokeObjectURL(u));
      }, 0);
    };
  }, []);

  const statusOf = useCallback(
    (item: PhotoItem): PhotoStatus => {
      if (item.origin === 'remote') return 'ready';
      if (!item.processed) return 'processing';
      if (uploaded.has(item.id)) return 'ready';
      const progress = uploads.get(item.id);
      return progress && !progress.failed ? 'uploading' : 'failed';
    },
    [uploads, uploaded],
  );

  // 讀回草稿：已存的照片（簽網址）＋上次沒傳完、還暫存在手機的。
  // 編輯已發佈的紀錄時 includePending 給 false：只放資料庫裡已有的，不撿上次沒存的暫存
  const load = useCallback(async (rows: CookPhoto[], includePending = true) => {
    const [pending, signed] = await Promise.all([
      includePending ? listPendingPhotos(cookId) : Promise.resolve([]),
      signPhotoUrls(rows.map((r) => r.feed_path)),
    ]);
    const known = new Set(rows.map((r) => r.id));
    // 上次建好資料列但沒來得及刪的暫存
    if (includePending && rows.length > 0) void settlePhotos([...known]);
    const next: PhotoItem[] = rows.map((r) => ({
      id: r.id, width: r.width, height: r.height, takenAt: r.taken_at, caption: r.caption,
      src: signed[r.feed_path] ?? '', origin: 'remote', processed: true, storagePath: r.storage_path, edit: parseEdit(r.edit),
    }));
    for (const p of pending) {
      if (known.has(p.id)) continue;
      originals.current.set(p.id, p.original);
      next.push({ id: p.id, width: p.width, height: p.height, takenAt: p.takenAt, src: blobUrl(p.preview), origin: 'local', processed: true, edit: parseEdit(p.edit as Json | null | undefined) });
    }
    itemsRef.current = next;
    setItems(next);
    processedListeners.current.forEach((l) => l());
    if (pending.length > 0) void flushPendingPhotos();
  }, [cookId, blobUrl]);

  const add = useCallback(
    (files: File[]) => {
      const { take, overflow } = takePicked(itemsRef.current.length, files);
      if (overflow) onErrorRef.current('overflow');
      if (take.length === 0) return;
      const fresh = take.map((file) => ({
        file,
        item: { id: newId(), width: 0, height: 0, src: blobUrl(file), origin: 'local', processed: false, edit: null } satisfies PhotoItem,
      }));
      setItems((prev) => [...prev, ...fresh.map((f) => f.item)]);
      void preloadWebpEncoder().catch(() => undefined);
      // 一張一張轉，手機不會一次吃太多記憶體
      for (const { file, item } of fresh) {
        queue.current = queue.current.then(async () => {
          try {
            const [userId, photo] = await Promise.all([currentUserId(), processPhoto(file)]);
            if (forgotten.current) return;
            originals.current.set(item.id, photo.blobs.original);
            await enqueuePhoto({ id: item.id, userId, ownerId: cookId, photo, keep: keepUntilSaved });
            if (dropped.current.has(item.id)) await dropPendingPhoto(item.id);
            const src = blobUrl(photo.blobs.feed);
            const patch = (p: PhotoItem): PhotoItem =>
              p.id === item.id ? { ...p, width: photo.width, height: photo.height, takenAt: photo.takenAt ?? null, src, processed: true } : p;
            itemsRef.current = itemsRef.current.map(patch);
            setItems((prev) => prev.map(patch));
            setRemoved((r) => (r ? { ...r, item: patch(r.item) } : r));
          } catch {
            itemsRef.current = itemsRef.current.filter((p) => p.id !== item.id);
            setItems((prev) => prev.filter((p) => p.id !== item.id));
            onErrorRef.current('processFailed');
          } finally {
            processedListeners.current.forEach((l) => l());
          }
        });
      }
    },
    [cookId, blobUrl, keepUntilSaved],
  );

  // 上傳完的通知只用來重新畫畫面；狀態由 uploaded 集合算出來
  useEffect(() => onPhotoUploaded(() => setItems((prev) => [...prev])), []);

  const remove = useCallback((id: string) => {
    const index = itemsRef.current.findIndex((p) => p.id === id);
    if (index < 0) return;
    setRemoved({ item: itemsRef.current[index] as PhotoItem, index });
    setItems((prev) => prev.filter((p) => p.id !== id));
    if (!keepUntilSaved) return;
    dropped.current.add(id);
    void dropPendingPhoto(id);
  }, [keepUntilSaved]);

  const removedRef = useRef(removed);
  removedRef.current = removed;
  const undo = useCallback(() => {
    const id = removedRef.current?.item.id;
    if (id && dropped.current.delete(id)) void restorePendingPhoto(id);
    setRemoved((r) => {
      if (r) setItems((prev) => { const next = [...prev]; next.splice(Math.min(r.index, next.length), 0, r.item); return next; });
      return null;
    });
  }, []);

  // 草稿發佈或丟掉了
  const forget = useCallback(() => {
    forgotten.current = true;
    void forgetPendingPhotos(cookId);
  }, [cookId]);

  const move = useCallback((from: number, to: number) => setItems((prev) => movePhoto(prev, from, to)), []);

  // 編輯照片按「完成」：有改的照片一次換上新的編輯（null 是回到沒編輯過）
  const applyEdits = useCallback((changes: ReadonlyMap<string, PhotoEdit | null>) => {
    if (changes.size === 0) return;
    const patch = (p: PhotoItem): PhotoItem => (changes.has(p.id) ? { ...p, edit: changes.get(p.id) ?? null } : p);
    itemsRef.current = itemsRef.current.map(patch);
    setItems((prev) => prev.map(patch));
    // 還沒有資料列的照片（傳完前就離開也要留得住）：編輯一起記進手機的暫存
    const local = new Map([...changes].filter(([id]) => itemsRef.current.find((p) => p.id === id)?.origin === 'local'));
    if (local.size > 0) void setPendingEdits(local).catch(() => undefined);
  }, []);

  // 編輯畫面放大時換上的最大的那個檔（草稿最大 3200px、已發佈 1600px）：手機上還有原檔就直接用，沒有才用簽名網址由瀏覽器下載。
  // release 把用掉的網址放掉
  const openLarge = useCallback(async (item: PhotoItem): Promise<{ url: string; release: () => void }> => {
    const local = originals.current.get(item.id);
    if (local) {
      const url = URL.createObjectURL(local);
      return { url, release: () => URL.revokeObjectURL(url) };
    }
    if (!item.storagePath) throw new Error('source_missing');
    const url = (await signPhotoUrls([item.storagePath]))[item.storagePath];
    if (!url) throw new Error('source_missing');
    return { url, release: () => undefined };
  }, []);

  // ── 發佈與儲存時用 ──
  // 等某張照片轉好，回傳它現在的樣子；拿掉了、轉不起來就丟錯，signal 中止丟 AbortError
  const waitProcessed = useCallback(
    (id: string, signal: AbortSignal) =>
      new Promise<PhotoItem>((resolve, reject) => {
        let off = () => {};
        const finish = (fn: () => void) => {
          off();
          signal.removeEventListener('abort', onAbort);
          fn();
        };
        const onAbort = () => finish(() => reject(new DOMException('aborted', 'AbortError')));
        const check = () => {
          const item = itemsRef.current.find((p) => p.id === id);
          if (!item) finish(() => reject(new Error('photo_gone')));
          else if (item.processed) finish(() => resolve(item));
        };
        if (signal.aborted) return onAbort();
        signal.addEventListener('abort', onAbort);
        processedListeners.current.add(check);
        off = () => void processedListeners.current.delete(check);
        check();
      }),
    [],
  );
  // 等原本的檔案傳完：雲端已經有的不用等
  const waitUploaded = useCallback((id: string, signal: AbortSignal) => {
    const item = itemsRef.current.find((p) => p.id === id);
    return item?.origin === 'remote' ? Promise.resolve() : waitForUpload(id, signal);
  }, []);
  // 原本照片的檔案（草稿最大 3200px）：手機上有的直接用，雲端的下載
  const getSource = useCallback(async (item: PhotoItem): Promise<Blob> => {
    const local = originals.current.get(item.id);
    if (local) return local;
    if (!item.storagePath) throw new Error('source_missing');
    const urls = await signPhotoUrls([item.storagePath]);
    const url = urls[item.storagePath];
    if (!url) throw new Error('source_missing');
    const res = await fetch(url);
    if (!res.ok) throw new Error('source_missing');
    return res.blob();
  }, []);

  return { items, setItems, statusOf, load, add, remove, undo, removed, move, applyEdits, openLarge, forget, waitProcessed, waitUploaded, getSource, settle: settlePhotos, retry: () => void flushPendingPhotos() };
}
