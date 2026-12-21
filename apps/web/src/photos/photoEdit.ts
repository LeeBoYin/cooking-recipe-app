// 草稿照片的編輯（05 `Photo.edit`）：整理格式、判斷「沒改過」、把裁切的位置換成要切的範圍（純函式，方便測試）。
// 「沒改過」一律存成空的（null）：資料庫把 edit 不是空的照片當成還沒套用，發佈與儲存會擋下來（16 `publish_cook`）。
import type { Json } from '@zhusha/shared-types';
import type { PhotoEdit, PhotoFilter, PhotoRatio } from '../data/cooks.ts';
import { clampState, cropRect, MIN_ZOOM, type CropGeometry, type CropState } from './cropMath.ts';
import { coverCrop, RATIO_VALUE } from './ratio.ts';
import type { Crop } from './sizes.ts';

export type EditCrop = NonNullable<PhotoEdit['crop']>;

export const PHOTO_MAX_ZOOM = 2;
// 濾鏡的名單與預設強度的唯一來源：放在這個輕的檔，filter.ts（濾鏡的運算）引用它，
// 發紀錄的頁面整理格式時就不用為了名單多下載濾鏡的運算
export const PHOTO_FILTERS = ['original', 'auto', 'bright', 'fresh', 'warm', 'rich'] as const satisfies readonly PhotoFilter[];
export const DEFAULT_STRENGTH = 50;
// 資料的型別（data/cooks.ts）多了一種濾鏡、這裡沒補上時，這行編譯不過
const everyFilterListed: [Exclude<PhotoFilter, (typeof PHOTO_FILTERS)[number]>] extends [never] ? true : false = true;
void everyFilterListed;
const isFilter = (value: unknown): value is PhotoFilter => (PHOTO_FILTERS as readonly unknown[]).includes(value);

// 整篇共用比例的照片：框的比例固定，最多放大 2 倍（再大會糊）
export const photoGeometry = (ratio: PhotoRatio): CropGeometry => ({ aspect: RATIO_VALUE[ratio], maxZoom: PHOTO_MAX_ZOOM });

const round = (v: number, digits: number) => Math.round(v * 10 ** digits) / 10 ** digits;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
// 差 0.05% 以內算同一個位置（置中、不放大），不存
const EPSILON = 0.0005;

// 裁切的位置整理成要存的樣子：位置取到小數 4 位、倍數取到 3 位，都夾在資料庫允許的範圍；置中、不放大就是沒有（undefined）
export function normalizeCrop(crop: EditCrop | null | undefined): EditCrop | undefined {
  if (!crop) return undefined;
  const { cx, cy, zoom } = crop;
  if (![cx, cy, zoom].every(Number.isFinite)) return undefined;
  const next = { cx: round(clamp(cx, 0, 1), 4), cy: round(clamp(cy, 0, 1), 4), zoom: round(clamp(zoom, MIN_ZOOM, PHOTO_MAX_ZOOM), 3) };
  if (Math.abs(next.cx - 0.5) <= EPSILON && Math.abs(next.cy - 0.5) <= EPSILON && next.zoom - MIN_ZOOM <= EPSILON) return undefined;
  return next;
}

// 整理成要存的 edit；什麼都沒改（原圖、沒有裁切）是 null
export function normalizeEdit(edit: PhotoEdit | null | undefined): PhotoEdit | null {
  if (!edit) return null;
  const crop = normalizeCrop(edit.crop);
  const filter: PhotoFilter = isFilter(edit.filter) ? edit.filter : 'original';
  if (filter === 'original' && !crop) return null;
  const strength = Number.isFinite(edit.strength) ? Math.round(clamp(edit.strength, 0, 100)) : DEFAULT_STRENGTH;
  return { schemaVersion: 1, filter, strength, ...(crop ? { crop } : {}) };
}

// 有調色（不是「原圖」）：畫出編輯後的樣子時要算像素
export const hasLookEdit = (edit: PhotoEdit | null | undefined): boolean => (normalizeEdit(edit)?.filter ?? 'original') !== 'original';

export const sameCrop = (a: EditCrop | null | undefined, b: EditCrop | null | undefined): boolean => {
  const x = normalizeCrop(a);
  const y = normalizeCrop(b);
  return !x || !y ? x === y : x.cx === y.cx && x.cy === y.cy && x.zoom === y.zoom;
};

export function sameEdit(a: PhotoEdit | null | undefined, b: PhotoEdit | null | undefined): boolean {
  const x = normalizeEdit(a);
  const y = normalizeEdit(b);
  if (!x || !y) return x === y;
  return x.filter === y.filter && x.strength === y.strength && sameCrop(x.crop, y.crop);
}

// 從資料庫讀回來的 edit（jsonb）：格式不對就當作沒有，不讓壞資料擋住畫面
export function parseEdit(value: Json | null | undefined): PhotoEdit | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const v = value as Record<string, Json | undefined>;
  if (v.schemaVersion !== 1 || !isFilter(v.filter)) return null;
  const strength = typeof v.strength === 'number' ? v.strength : DEFAULT_STRENGTH;
  let crop: EditCrop | undefined;
  const c = v.crop;
  if (c && typeof c === 'object' && !Array.isArray(c) && typeof c.cx === 'number' && typeof c.cy === 'number' && typeof c.zoom === 'number') {
    crop = { cx: c.cx, cy: c.cy, zoom: c.zoom };
  }
  return normalizeEdit({ schemaVersion: 1, filter: v.filter, strength, crop });
}

// 存的位置（0–1）→ 照片像素的狀態；照這篇現在的比例夾回照片裡（換了比例之後，超出照片的移回來）
export function stateFromCrop(width: number, height: number, ratio: PhotoRatio, crop: EditCrop | null | undefined): CropState {
  const g = photoGeometry(ratio);
  const c = crop ?? { cx: 0.5, cy: 0.5, zoom: MIN_ZOOM };
  return clampState(width, height, g, { cx: c.cx * width, cy: c.cy * height, zoom: c.zoom });
}

// 照片像素的狀態 → 要存的位置
export function cropFromState(width: number, height: number, ratio: PhotoRatio, s: CropState): EditCrop | undefined {
  const c = clampState(width, height, photoGeometry(ratio), s);
  return normalizeCrop({ cx: c.cx / width, cy: c.cy / height, zoom: c.zoom });
}

// 這張照片在這個比例下要切的範圍（照片像素）；沒有裁切的位置就是置中
export function cropRectFor(width: number, height: number, ratio: PhotoRatio, crop: EditCrop | null | undefined): Crop {
  const normalized = normalizeCrop(crop);
  if (!normalized) return coverCrop(width, height, ratio);
  return cropRect(width, height, photoGeometry(ratio), stateFromCrop(width, height, ratio, normalized));
}

// 畫出編輯後的樣子要看的那一塊（照片像素，沒取整數）：先是這篇比例的裁切範圍；
// 外面的框不是這個比例（例如方形的縮圖）時，再從裡面置中取最大的一塊（和發佈後的縮圖一樣）
export function viewRect(
  width: number,
  height: number,
  ratio: PhotoRatio,
  crop: EditCrop | null | undefined,
  viewAspect?: number,
): Crop {
  const r = cropRectFor(width, height, ratio, crop);
  if (!viewAspect || !(viewAspect > 0)) return r;
  if (r.width / r.height > viewAspect) {
    const w = r.height * viewAspect;
    return { x: r.x + (r.width - w) / 2, y: r.y, width: w, height: r.height };
  }
  const h = r.width / viewAspect;
  return { x: r.x, y: r.y + (r.height - h) / 2, width: r.width, height: h };
}
