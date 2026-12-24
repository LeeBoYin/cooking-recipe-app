// 公開頁的預覽圖（04 ADR-07）：作者的手機用代表照畫成 1200×630 的 JPEG，伺服器不處理圖片。
import { getCookPhotos } from '../data/cooks.ts';
import { signPhotoUrls } from '../data/photos.ts';
import { clearSharePreview, uploadSharePreview } from '../data/publicShare.ts';
import { coverCrop, PREVIEW_HEIGHT, PREVIEW_QUALITY, PREVIEW_WIDTH } from './previewCrop.ts';

/** 用這筆紀錄的代表照（第一張）畫預覽圖 */
export async function drawSharePreview(cookId: string): Promise<Blob> {
  const [first] = await getCookPhotos(cookId);
  if (!first) throw new Error('no_photo');
  const url = (await signPhotoUrls([first.storage_path]))[first.storage_path];
  if (!url) throw new Error('image_unavailable');
  // 抓圖的做法和調色共用（同一個網址先被沒有 CORS 的 <img> 快取過時要重抓），用到才載入
  const { fetchBitmap } = await import('../photos/look.ts');
  const bitmap = await fetchBitmap(url);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = PREVIEW_WIDTH;
    canvas.height = PREVIEW_HEIGHT;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('no_canvas');
    const { sx, sy, sw, sh } = coverCrop(bitmap.width, bitmap.height);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, PREVIEW_WIDTH, PREVIEW_HEIGHT);
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('no_blob'))), 'image/jpeg', PREVIEW_QUALITY);
    });
  } finally {
    bitmap.close();
  }
}

/** 公開中的連結重做預覽圖；先拿掉舊的，做不出來時貼出去用預設的分享圖，不會是舊照片 */
export async function remakeSharePreview(cookId: string, userId: string): Promise<void> {
  await clearSharePreview(cookId);
  await uploadSharePreview(cookId, userId, await drawSharePreview(cookId));
}
