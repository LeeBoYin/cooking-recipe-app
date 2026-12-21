// 發佈與儲存的進度（17 第五節〈發佈與儲存的等待〉）：照真的做完的步驟算。
// 要輸出的照片 4 步（輸出一步、三個檔案各一步），不用輸出的 3 步（三個檔案）；已經好的先算進去。
import type { OutputEntry } from './outputPool.ts';

export type ProgressItem = {
  id: string;
  // 要輸出（比例不符）；還不知道尺寸的轉檔中照片算不用輸出
  output: boolean;
};

export interface ProgressInput {
  items: ProgressItem[];
  entryOf: (id: string) => OutputEntry | undefined;
  // 原本的檔案：已經傳完，或傳了幾個（0–3）
  uploaded: (id: string) => boolean;
  uploadedFiles: (id: string) => number;
}

export interface Progress {
  // 做完的照片張數
  photosDone: number;
  photos: number;
  steps: number;
  total: number;
}

export function publishProgress(input: ProgressInput): Progress {
  let steps = 0;
  let total = 0;
  let photosDone = 0;
  for (const item of input.items) {
    if (item.output) {
      const entry = input.entryOf(item.id);
      const phase = entry?.phase;
      const done = phase === 'done' ? 4 : phase === 'uploading' ? 1 + (entry?.uploaded ?? 0) : 0;
      total += 4;
      steps += done;
      if (done === 4) photosDone++;
    } else {
      const done = input.uploaded(item.id) ? 3 : Math.min(3, input.uploadedFiles(item.id));
      total += 3;
      steps += done;
      if (done === 3) photosDone++;
    }
  }
  return { photosDone, photos: input.items.length, steps, total };
}

// 只往前、不倒退：換成別種算法（例如輸出做到一半才知道尺寸）時，條不會往回縮
export function monotonic(previous: number, next: number): number {
  return Math.max(previous, next);
}
