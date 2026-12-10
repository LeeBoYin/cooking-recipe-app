// 整理照片拖曳的排序計算（純函式，不碰畫面）。尺寸要和 PhotoStage 的縮圖一致。
import { movePhoto } from './model.ts';

export const THUMB = 88;
export const GAP = 12;
export const STEP = THUMB + GAP;

// 被拖的縮圖中心落在第幾格（0 起算，限制在 0～count-1）。dx 是縮圖相對原位置的水平位移
export function dropSlot(from: number, dx: number, count: number): number {
  if (count <= 0) return 0;
  const center = from * STEP + THUMB / 2 + dx;
  return Math.min(Math.max(Math.floor(center / STEP), 0), count - 1);
}

// 拖曳中的預覽順序（照片 ID）
export function previewOrder(ids: readonly string[], from: number, to: number): string[] {
  return movePhoto(ids, from, to);
}

// 其他縮圖讓位：原本在 index 的縮圖，要往旁邊移幾格（-1、0、+1）
export function slotShift(index: number, from: number, to: number): -1 | 0 | 1 {
  if (index === from) return 0;
  if (from < to && index > from && index <= to) return -1;
  if (from > to && index >= to && index < from) return 1;
  return 0;
}

// 縮圖列靠近左右邊緣時的自動捲動速度（px／幀，負的往左）；離邊緣越近越快
export function autoScrollSpeed(clientX: number, left: number, right: number, edge = 48, max = 10): number {
  if (clientX < left + edge) return -Math.ceil((Math.min(left + edge - clientX, edge) / edge) * max);
  if (clientX > right - edge) return Math.ceil((Math.min(clientX - (right - edge), edge) / edge) * max);
  return 0;
}

// 目前這張用照片 ID 記：不見了（刪掉）就改看原本位置附近的那張
export function resolveCurrent(ids: readonly string[], currentId: string | null, lastIndex: number): string | null {
  if (ids.length === 0) return null;
  if (currentId && ids.includes(currentId)) return currentId;
  return ids[Math.min(Math.max(lastIndex, 0), ids.length - 1)] ?? null;
}
