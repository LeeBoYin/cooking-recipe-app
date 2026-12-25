// 發佈與儲存的等待用的 hook 與進度條（17 第五節〈發佈與儲存的等待〉）。發紀錄（RecordPage）與編輯紀錄（CookPage）共用。
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { t } from '../../i18n/index.ts';
import { appOutputDeps } from '../../photos/outputDeps.ts';
import { needsOutput, outputSpecOf } from '../../photos/output.ts';
import { OutputPool, type OutputSnapshot } from '../../photos/outputPool.ts';
import { publishProgress, type Progress } from '../../photos/publishProgress.ts';
import { getUploadedPhotoIds, getUploadState, subscribeUploads } from '../../photos/uploadQueue.ts';
import type { PhotoRatio } from '../../data/cooks.ts';
import type { PhotoItem } from './usePhotos.ts';

// 這個畫面的輸出池：離開畫面就整個丟掉（開發模式的 StrictMode 會先卸載再掛載一次，那時不能丟）
export function useOutputPool(): { pool: OutputPool; snapshot: OutputSnapshot } {
  const ref = useRef<OutputPool | null>(null);
  ref.current ??= new OutputPool(appOutputDeps);
  const pool = ref.current;
  const snapshot = useSyncExternalStore(pool.subscribe, pool.getSnapshot);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      window.setTimeout(() => {
        if (!alive.current) pool.dispose();
      }, 0);
    };
  }, [pool]);
  return { pool, snapshot };
}

// 超過 2 秒才顯示、進度只往前不倒退。active：已經按了發佈（儲存）、還在等
export function usePublishProgress(
  active: boolean,
  items: PhotoItem[],
  ratio: PhotoRatio | null,
  pool: OutputPool,
): { progress: Progress; fraction: number; show: boolean } {
  // 上傳的進度在模組裡，換了就重新算
  useSyncExternalStore(subscribeUploads, getUploadState);
  const uploads = getUploadState();
  const uploaded = getUploadedPhotoIds();
  const progress = publishProgress({
    items: items.map((p) => ({ id: p.id, output: !!ratio && p.processed && needsOutput(p, outputSpecOf(ratio, p.edit)) })),
    entryOf: (id) => {
      const item = items.find((p) => p.id === id);
      return ratio && item ? pool.get(id, outputSpecOf(ratio, item.edit)) : undefined;
    },
    uploaded: (id) => items.find((p) => p.id === id)?.origin === 'remote' || uploaded.has(id),
    uploadedFiles: (id) => uploads.get(id)?.done ?? 0,
  });
  const raw = progress.total === 0 ? 0 : progress.steps / progress.total;
  const best = useRef(0);
  if (!active) best.current = 0;
  else best.current = Math.max(best.current, raw);

  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!active) {
      setLate(false);
      return;
    }
    const timer = window.setTimeout(() => setLate(true), 2000);
    return () => window.clearTimeout(timer);
  }, [active]);
  return { progress, fraction: best.current, show: active && late };
}

// 發佈按鈕上方、編輯紀錄的頂端列下面：「正在處理照片 2 / 5」、進度條、「先不要離開這個畫面」
export function PublishProgress({ progress, fraction }: { progress: Progress; fraction: number }) {
  const [shown, setShown] = useState(false);
  useEffect(() => setShown(true), []);
  const index = Math.min(progress.photosDone + 1, Math.max(progress.photos, 1));
  const text = t('record.photos.progress', { index, total: progress.photos });
  return (
    <div className={`mb-3 flex flex-col gap-1.5 transition-opacity duration-200 motion-reduce:transition-none ${shown ? 'opacity-100' : 'opacity-0'}`}>
      <p className="m-0 text-small text-ink">{text}</p>
      <div
        role="progressbar"
        aria-label={text}
        aria-valuemin={0}
        aria-valuemax={progress.photos}
        aria-valuenow={progress.photosDone}
        aria-valuetext={text}
        className="h-1 overflow-hidden rounded-full bg-surface-2"
      >
        <div className="h-full rounded-full bg-brand" style={{ width: `${Math.round(fraction * 100)}%` }} />
      </div>
      <p className="m-0 text-small text-ink-muted">{t('record.photos.dontLeave')}</p>
    </div>
  );
}
