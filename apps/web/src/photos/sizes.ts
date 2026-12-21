// 三種尺寸的計算（純函式，方便測試）。長邊：原圖 1600px、動態圖 1080px、縮圖 400px（04 ADR-06）。
// 草稿期間的原圖存大一點（3200px，裁切放大才清楚）；發佈與儲存時輸出才縮成 1600px。

export const PHOTO_SIZES = { original: 1600, feed: 1080, thumb: 400 } as const;
// 草稿的原圖：長邊 3200px；單張超過 bucket 的上限時改用 2400px 再轉一次
export const DRAFT_ORIGINAL_EDGES = [3200, 2400] as const;
// photos bucket 的單檔上限（和 migration 的 file_size_limit 相同）
export const PHOTO_FILE_MAX_BYTES = 2 * 1024 * 1024;
export type PhotoVariant = keyof typeof PHOTO_SIZES;

export type Crop = { x: number; y: number; width: number; height: number };

// 長邊縮到上限；原圖不夠大就維持原尺寸，不放大
export function fitLongEdge(width: number, height: number, maxEdge: number): { width: number; height: number } {
  const long = Math.max(width, height);
  if (long <= maxEdge) return { width, height };
  const scale = maxEdge / long;
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

// 依序試每一種長邊，第一個不超過上限的就用；都超過就用最後一個（最小的）。encodeAt 用該長邊轉出檔案
export async function encodeWithinLimit<T extends { size: number }>(
  edges: readonly number[],
  maxBytes: number,
  encodeAt: (edge: number) => Promise<T>,
): Promise<{ edge: number; blob: T }> {
  let last: { edge: number; blob: T } | undefined;
  for (const edge of edges) {
    last = { edge, blob: await encodeAt(edge) };
    if (last.blob.size <= maxBytes) return last;
  }
  if (!last) throw new Error('no_edges');
  return last;
}
