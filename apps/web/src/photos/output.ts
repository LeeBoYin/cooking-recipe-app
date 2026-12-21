// 照片的輸出（04 ADR-06 第 6 點）：把原本的照片裁成選定的比例，產生三種尺寸的新照片。
// 草稿存原本的照片加參數，發佈與儲存時才輸出；輸出成新的照片 ID，因為照片檔快取一年，蓋掉舊檔別人會一直看到舊的。
// 輸出要做什麼只在這個檔案決定：之後加裁切的位置、調色，都是在 OutputSpec 加欄位、在 renderOutput 加一步。
import type { PhotoRatio } from '../data/cooks.ts';
import { renderVariants } from './process.ts';
import { coverCrop, matchesRatio } from './ratio.ts';
import type { PhotoVariant } from './sizes.ts';

// 一張照片要輸出成什麼樣子
export type OutputSpec = { ratio: PhotoRatio };

// 同樣的參數就是同一個輸出（做好的用「照片 ID＋這個」記住，參數沒變就不重做）
export const outputKey = (spec: OutputSpec): string => spec.ratio;

// 比例本來就符合、也沒編輯過的照片不用輸出，沿用原本的檔案
export function needsOutput(photo: { width: number; height: number }, spec: OutputSpec): boolean {
  return !matchesRatio(photo.width, photo.height, spec.ratio);
}

export type Rendered = { blobs: Record<PhotoVariant, Blob>; width: number; height: number };

// source 是原本照片的 1600px 檔（已轉正）
export async function renderOutput(source: Blob, spec: OutputSpec): Promise<Rendered> {
  const bitmap = await createImageBitmap(source, { imageOrientation: 'from-image' });
  try {
    // 先一律置中裁
    return await renderVariants(bitmap, coverCrop(bitmap.width, bitmap.height, spec.ratio));
  } finally {
    bitmap.close();
  }
}
