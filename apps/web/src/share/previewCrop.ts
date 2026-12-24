// 公開頁預覽圖的裁法（17〈公開頁的預覽圖〉）：從照片正中間裁滿 1200×630，不留邊、不疊字。
export const PREVIEW_WIDTH = 1200;
export const PREVIEW_HEIGHT = 630;
export const PREVIEW_QUALITY = 0.85;

/** 來源照片要取哪一塊，放大縮小後剛好填滿目標 */
export function coverCrop(width: number, height: number, targetWidth = PREVIEW_WIDTH, targetHeight = PREVIEW_HEIGHT) {
  const scale = Math.max(targetWidth / width, targetHeight / height);
  const sw = targetWidth / scale;
  const sh = targetHeight / scale;
  return { sx: (width - sw) / 2, sy: (height - sh) / 2, sw, sh };
}
