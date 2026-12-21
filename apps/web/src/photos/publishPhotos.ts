// 發佈與儲存時，湊出要送給 publish_cook、update_cook 的照片清單（02 A〈發佈的等待〉）：
// 要輸出的等輸出做好（沒做的現在排進去），不用輸出的等原本的檔案傳完。清單裡一律是已經套用的照片。
import type { PhotoEdit, PhotoRatio, PhotoInput } from '../data/cooks.ts';
import { needsOutput, outputSpecOf, type OutputSpec } from './output.ts';
import type { OutputJob, OutputPool } from './outputPool.ts';

export interface PublishItem {
  id: string;
  width: number;
  height: number;
  caption?: string | null;
  takenAt?: string | null;
  // 草稿存的編輯（裁切的位置）；沒編輯過是空的
  edit?: PhotoEdit | null;
}

export interface CollectDeps {
  pool: Pick<OutputPool, 'want' | 'whenDone' | 'retryFailed'>;
  // 還在轉檔的照片等轉好（轉不好、被拿掉了就丟錯）
  waitProcessed: (id: string, signal: AbortSignal) => Promise<PublishItem>;
  // 等原本的檔案傳完（傳不成功就丟錯）
  waitUploaded: (id: string, signal: AbortSignal) => Promise<void>;
  job: (item: PublishItem, spec: OutputSpec) => OutputJob;
  // 上次沒傳成功的先重傳
  retryUploads: () => void;
}

// output：輸出做不起來；upload：檔案傳不上去。照規格都是提示「照片沒傳成功，再按一次發佈」
export class PhotosNotReady extends Error {
  constructor(readonly reason: 'output' | 'upload') {
    super(`photos_not_ready:${reason}`);
  }
}

export const isAbort = (e: unknown): boolean => e instanceof DOMException && e.name === 'AbortError';

// ratio 是 null（沒選過比例的舊紀錄）：照片不輸出，只等傳完
export async function collectPhotos(ids: string[], ratio: PhotoRatio | null, deps: CollectDeps, signal: AbortSignal): Promise<PhotoInput[]> {
  deps.retryUploads();
  const items: PublishItem[] = [];
  for (const id of ids) {
    try {
      items.push(await deps.waitProcessed(id, signal));
    } catch (e) {
      if (isAbort(e)) throw e;
      throw new PhotosNotReady('output');
    }
  }
  // 每張照片各有各的輸出參數（比例是整篇共用的，裁切的位置是各自的）
  const specOf = (item: PublishItem): OutputSpec | null => (ratio ? outputSpecOf(ratio, item.edit) : null);
  const outputs = items.filter((p) => {
    const spec = specOf(p);
    return !!spec && needsOutput(p, spec);
  });
  if (ratio) {
    deps.pool.retryFailed();
    deps.pool.want(outputs.map((p) => deps.job(p, specOf(p) as OutputSpec)));
  }
  const list: PhotoInput[] = [];
  for (const item of items) {
    const base = { caption: item.caption ?? null, taken_at: item.takenAt ?? null };
    if (outputs.includes(item)) {
      try {
        const out = await deps.pool.whenDone(item.id, specOf(item) as OutputSpec, signal);
        list.push({ id: out.id, width: out.width, height: out.height, ...base });
      } catch (e) {
        if (isAbort(e)) throw e;
        throw new PhotosNotReady('output');
      }
    } else {
      try {
        await deps.waitUploaded(item.id, signal);
      } catch (e) {
        if (isAbort(e)) throw e;
        throw new PhotosNotReady('upload');
      }
      list.push({ id: item.id, width: item.width, height: item.height, ...base });
    }
  }
  return list;
}
