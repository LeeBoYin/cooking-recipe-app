// 三種尺寸的計算（純函式，方便測試）。長邊：原圖 1600px、動態圖 1080px、縮圖 400px（04 ADR-06）。

export const PHOTO_SIZES = { original: 1600, feed: 1080, thumb: 400 } as const;
export type PhotoVariant = keyof typeof PHOTO_SIZES;

export type Crop = { x: number; y: number; width: number; height: number };

// 長邊縮到上限；原圖不夠大就維持原尺寸，不放大
export function fitLongEdge(width: number, height: number, maxEdge: number): { width: number; height: number } {
  const long = Math.max(width, height);
  if (long <= maxEdge) return { width, height };
  const scale = maxEdge / long;
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}
