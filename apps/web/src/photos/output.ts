// 照片的輸出（04 ADR-06 第 6 點）：把原本的照片裁成選定的比例，產生三種尺寸的新照片。
// 草稿存原本的照片加參數，發佈與儲存時才輸出；輸出成新的照片 ID，因為照片檔快取一年，蓋掉舊檔別人會一直看到舊的。
// 輸出要做什麼只在這個檔案決定：裁切的位置已經在 OutputSpec；之後加調色，一樣是加欄位、在 renderOutput 加一步。
import type { PhotoEdit, PhotoRatio } from '../data/cooks.ts';
import { cropRectFor, normalizeCrop, type EditCrop } from './photoEdit.ts';
import { renderVariants } from './process.ts';
import { matchesRatio } from './ratio.ts';
import { PHOTO_SIZES, type PhotoVariant } from './sizes.ts';

// 一張照片要輸出成什麼樣子
// crop：露出的部位（05 `Photo.edit.crop`）；沒有就是置中、不放大
export type OutputSpec = { ratio: PhotoRatio; crop?: EditCrop };

// 同樣的參數就是同一個輸出（做好的用「照片 ID＋這個」記住，參數沒變就不重做）
export function outputKey(spec: OutputSpec): string {
  const crop = normalizeCrop(spec.crop);
  return crop ? `${spec.ratio}|${crop.cx},${crop.cy},${crop.zoom}` : spec.ratio;
}

// 這張照片在這篇的比例下要輸出成什麼；edit 是草稿存的編輯（整理成要存的樣子，沒改過就只有比例）
export function outputSpecOf(ratio: PhotoRatio, edit: PhotoEdit | null | undefined): OutputSpec {
  const crop = normalizeCrop(edit?.crop);
  return crop ? { ratio, crop } : { ratio };
}

// 比例本來就符合、也沒編輯過（沒有裁切的位置）、長邊也不超過 1600px 的照片不用輸出，沿用原本的檔案。
// 草稿的原圖最大 3200px，長邊超過 1600px 的一律要輸出（縮成 1600px），已發佈的紀錄不放大檔
export function needsOutput(photo: { width: number; height: number }, spec: OutputSpec): boolean {
  return (
    Math.max(photo.width, photo.height) > PHOTO_SIZES.original ||
    !matchesRatio(photo.width, photo.height, spec.ratio) ||
    normalizeCrop(spec.crop) !== undefined
  );
}

export type Rendered = { blobs: Record<PhotoVariant, Blob>; width: number; height: number };

// source 是原本照片的檔（已轉正；草稿最大 3200px，已發佈的 1600px）；輸出的原圖長邊最多 1600px
export async function renderOutput(source: Blob, spec: OutputSpec): Promise<Rendered> {
  const bitmap = await createImageBitmap(source, { imageOrientation: 'from-image' });
  try {
    // 沒有裁切的位置就置中裁；位置照這篇現在的比例夾回照片裡（換了比例之後，超出照片的移回來）
    return await renderVariants(bitmap, cropRectFor(bitmap.width, bitmap.height, spec.ratio, spec.crop));
  } finally {
    bitmap.close();
  }
}
