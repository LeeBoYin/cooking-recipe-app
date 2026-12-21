// 選好照片之後，在手機端處理：先讀拍攝時間 → 解碼並轉正 → 產生三種尺寸的 WebP。
// 重新編碼會拿掉 EXIF（含 GPS），只留下我們另外讀出的拍攝時間。
import { encodeWebp } from './encode.ts';
import { readTakenAt } from './exif.ts';
import { AVATAR_SIZE } from './avatarCrop.ts';
import { DRAFT_ORIGINAL_EDGES, PHOTO_FILE_MAX_BYTES, PHOTO_SIZES, encodeWithinLimit, fitLongEdge, type Crop, type PhotoVariant } from './sizes.ts';

export type ProcessedPhoto = {
  blobs: Record<PhotoVariant, Blob>;
  width: number; // 原圖的尺寸
  height: number;
  takenAt?: string; // ISO 時間
};

// 一張已轉正的圖，裁出 crop（不給就整張）後輸出三種尺寸；width、height 是 original 那一張的尺寸。
// originalEdges：原圖試的長邊，依序試到檔案不超過 bucket 的上限為止（預設是發佈的 1600px）；動態圖與縮圖不受影響。
// 照片的比例與之後的編輯都走這裡：輸出的流程集中在這一個地方（見 output.ts）
export async function renderVariants(
  bitmap: ImageBitmap | HTMLCanvasElement,
  crop: Crop = { x: 0, y: 0, width: bitmap.width, height: bitmap.height },
  originalEdges: readonly number[] = [PHOTO_SIZES.original],
): Promise<{ blobs: Record<PhotoVariant, Blob>; width: number; height: number }> {
  const draw = async (size: { width: number; height: number }): Promise<Blob> => {
    const canvas = document.createElement('canvas');
    canvas.width = size.width;
    canvas.height = size.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('canvas_unavailable');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, crop.x, crop.y, crop.width, crop.height, 0, 0, size.width, size.height);
    return encodeWebp(canvas);
  };
  // 照片本來就沒有比較小的那個長邊大，再試一次也一樣，不用試
  const long = Math.max(crop.width, crop.height);
  const edges = originalEdges.filter((e, i) => i === 0 || long > e);
  const { blob: original, edge } = await encodeWithinLimit(edges, PHOTO_FILE_MAX_BYTES, (e) =>
    draw(fitLongEdge(crop.width, crop.height, e)),
  );
  const originalSize = fitLongEdge(crop.width, crop.height, edge);
  const blobs = { original } as Record<PhotoVariant, Blob>;
  // 動態圖與縮圖從原圖的尺寸往下縮：長邊上限不變（原圖比較小就維持原本大小，不放大）
  for (const variant of ['feed', 'thumb'] as const) {
    blobs[variant] = await draw(fitLongEdge(originalSize.width, originalSize.height, PHOTO_SIZES[variant]));
  }
  return { blobs, width: originalSize.width, height: originalSize.height };
}

// 不裁切
export async function processPhoto(file: Blob): Promise<ProcessedPhoto> {
  const takenAt = readTakenAt(await file.arrayBuffer());
  // from-image：依 EXIF 的方向轉正，之後的 canvas 不再帶方向資訊
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    const { blobs, width, height } = await renderVariants(bitmap, undefined, DRAFT_ORIGINAL_EDGES);
    return { blobs, width, height, takenAt: takenAt?.toISOString() };
  } finally {
    bitmap.close();
  }
}

// 大頭貼：只輸出 400px 的正方形。crop 是使用者在圓框裡選好的範圍（照片像素，已轉正）。
// 重新編碼會拿掉 EXIF（含 GPS），也不讀拍攝時間。
export async function processAvatar(file: Blob, crop: Crop): Promise<Blob> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    return await renderAvatar(bitmap, crop);
  } finally {
    bitmap.close();
  }
}

export async function renderAvatar(bitmap: ImageBitmap, crop: Crop): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = AVATAR_SIZE;
  canvas.height = AVATAR_SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas_unavailable');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, crop.x, crop.y, crop.width, crop.height, 0, 0, AVATAR_SIZE, AVATAR_SIZE);
  return encodeWebp(canvas);
}

// 回報的截圖：只要一種尺寸，長邊 1600px 的 WebP，一張最多 1 MB（超過就再縮）。
export const SCREENSHOT_MAX_BYTES = 1024 * 1024;

export async function processScreenshot(file: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    for (const edge of [PHOTO_SIZES.original, 1200, 800]) {
      const size = fitLongEdge(bitmap.width, bitmap.height, edge);
      const canvas = document.createElement('canvas');
      canvas.width = size.width;
      canvas.height = size.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('canvas_unavailable');
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(bitmap, 0, 0, size.width, size.height);
      const blob = await encodeWebp(canvas);
      if (blob.size <= SCREENSHOT_MAX_BYTES) return blob;
    }
    throw new Error('screenshot_too_large');
  } finally {
    bitmap.close();
  }
}
