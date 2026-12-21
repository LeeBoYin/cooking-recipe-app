// 整篇照片共用的比例（02 H〈照片的比例〉）：純函式，方便測試。
import type { PhotoRatio } from '../data/cooks.ts';
import type { Crop } from './sizes.ts';

// 寬 ÷ 高：直 4:5、方 1:1、橫 4:3
export const RATIO_VALUE: Record<PhotoRatio, number> = { tall: 4 / 5, square: 1, wide: 4 / 3 };

// 最接近的比例（用對數算距離，直的和橫的才對稱）：
// 預設比例照第一張照片的方向；沒選過比例的舊紀錄加照片時，照現在顯示的框（photoFrameRatio）挑最接近的一種
export function nearestRatio(aspect: number): PhotoRatio {
  if (!(aspect > 0) || !Number.isFinite(aspect)) return 'square';
  let best: PhotoRatio = 'square';
  let bestDistance = Infinity;
  for (const [ratio, value] of Object.entries(RATIO_VALUE) as [PhotoRatio, number][]) {
    const distance = Math.abs(Math.log(aspect / value));
    if (distance < bestDistance) {
      best = ratio;
      bestDistance = distance;
    }
  }
  return best;
}

// 照片的寬高比和選定的比例差不多（誤差 2% 以內，和資料庫的 cook_photos_pending 相同，給取整數用）
export function matchesRatio(width: number, height: number, ratio: PhotoRatio): boolean {
  if (!(width > 0) || !(height > 0)) return false;
  return Math.abs(width / height / RATIO_VALUE[ratio] - 1) <= 0.02;
}

// 置中裁成選定比例的範圍（照片像素）：能框進照片的最大一塊
export function coverCrop(width: number, height: number, ratio: PhotoRatio): Crop {
  const target = RATIO_VALUE[ratio];
  if (width / height > target) {
    const w = Math.max(1, Math.min(width, Math.round(height * target)));
    return { x: Math.round((width - w) / 2), y: 0, width: w, height };
  }
  const h = Math.max(1, Math.min(height, Math.round(width / target)));
  return { x: 0, y: Math.round((height - h) / 2), width, height: h };
}

// 整理照片的大圖：正方形的格子裡，選定比例的框佔多大（百分比）。框一律置中、貼齊格子的一邊
// 也能直接給寬 ÷ 高（沒選過比例的舊紀錄：照第一張的比例夾在 photoFrameRatio 的範圍內）
export function ratioFrame(ratio: PhotoRatio | number): { width: number; height: number } {
  const value = typeof ratio === 'number' ? ratio : RATIO_VALUE[ratio];
  return value <= 1 ? { width: value * 100, height: 100 } : { width: 100, height: (1 / value) * 100 };
}
