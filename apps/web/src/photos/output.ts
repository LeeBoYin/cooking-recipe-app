// 照片的輸出（04 ADR-06 第 6 點）：把原本的照片裁成選定的比例，產生三種尺寸的新照片。
// 草稿存原本的照片加參數，發佈與儲存時才輸出；輸出成新的照片 ID，因為照片檔快取一年，蓋掉舊檔別人會一直看到舊的。
// 輸出要做什麼只在這個檔案決定：裁切的位置與調色（濾鏡與強度）都在 OutputSpec，renderOutput 裁好之後再調色。
import type { PhotoEdit, PhotoFilter, PhotoRatio } from '../data/cooks.ts';
import { cropRectFor, DEFAULT_STRENGTH, normalizeCrop, normalizeEdit, type EditCrop } from './photoEdit.ts';
import { renderVariants } from './process.ts';
import { matchesRatio } from './ratio.ts';
import { PHOTO_SIZES, type PhotoVariant } from './sizes.ts';

// 一張照片要輸出成什麼樣子
// crop：露出的部位（05 `Photo.edit.crop`）；沒有就是置中、不放大
// filter、strength：調色（05 `Photo.edit.filter`、`strength`）；沒有或「原圖」就是沒調色。「自動」沒有風格，不看強度
export type OutputSpec = { ratio: PhotoRatio; crop?: EditCrop; filter?: PhotoFilter; strength?: number };

// 整理成輸出真正會用到的調色：原圖沒有；自動沒有強度
function lookOfSpec(spec: OutputSpec): { filter: PhotoFilter; strength?: number } | undefined {
  const { filter, strength } = spec;
  if (!filter || filter === 'original') return undefined;
  if (filter === 'auto') return { filter };
  return { filter, strength: Number.isFinite(strength) ? Math.round(Math.min(100, Math.max(0, strength as number))) : DEFAULT_STRENGTH };
}

// 同樣的參數就是同一個輸出（做好的用「照片 ID＋這個」記住，參數沒變就不重做）
export function outputKey(spec: OutputSpec): string {
  const crop = normalizeCrop(spec.crop);
  const look = lookOfSpec(spec);
  const parts: string[] = [spec.ratio];
  if (crop) parts.push(`${crop.cx},${crop.cy},${crop.zoom}`);
  if (look) parts.push(look.strength === undefined ? look.filter : `${look.filter}:${look.strength}`);
  return parts.join('|');
}

// 這張照片在這篇的比例下要輸出成什麼；edit 是草稿存的編輯（整理成要存的樣子，沒改過就只有比例）
export function outputSpecOf(ratio: PhotoRatio, edit: PhotoEdit | null | undefined): OutputSpec {
  const e = normalizeEdit(edit);
  if (!e) return { ratio };
  return { ratio, ...(e.crop ? { crop: e.crop } : {}), ...(e.filter !== 'original' ? { filter: e.filter, strength: e.strength } : {}) };
}

// 比例本來就符合、也沒編輯過（沒有裁切的位置、沒調色）、長邊也不超過 1600px 的照片不用輸出，沿用原本的檔案。
// 草稿的原圖最大 3200px，長邊超過 1600px 的一律要輸出（縮成 1600px），已發佈的紀錄不放大檔
export function needsOutput(photo: { width: number; height: number }, spec: OutputSpec): boolean {
  return (
    Math.max(photo.width, photo.height) > PHOTO_SIZES.original ||
    !matchesRatio(photo.width, photo.height, spec.ratio) ||
    normalizeCrop(spec.crop) !== undefined ||
    lookOfSpec(spec) !== undefined
  );
}

export type Rendered = { blobs: Record<PhotoVariant, Blob>; width: number; height: number };

// source 是原本照片的檔（已轉正；草稿最大 3200px，已發佈的 1600px）；輸出的原圖長邊最多 1600px
export async function renderOutput(source: Blob, spec: OutputSpec): Promise<Rendered> {
  const bitmap = await createImageBitmap(source, { imageOrientation: 'from-image' });
  try {
    // 沒有裁切的位置就置中裁；位置照這篇現在的比例夾回照片裡（換了比例之後，超出照片的移回來）
    const rect = cropRectFor(bitmap.width, bitmap.height, spec.ratio, spec.crop);
    const look = lookOfSpec(spec);
    if (!look) return await renderVariants(bitmap, rect);
    // 調色的運算到這裡才載入（發紀錄的頁面沒用到調色時不用下載）。分析用整張照片，不受裁切影響
    const { renderLooked, releaseCanvas } = await import('./look.ts');
    const canvas = renderLooked(bitmap, rect, look.filter, look.strength);
    try {
      return await renderVariants(canvas, { x: 0, y: 0, width: canvas.width, height: canvas.height });
    } finally {
      releaseCanvas(canvas);
    }
  } finally {
    bitmap.close();
  }
}
