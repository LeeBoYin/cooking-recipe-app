// 「拼一張」的放大與拖曳（17 第七節〈拼一張的畫布〉），純函式。
// 位置一律相對成品原本的中心：transform-origin 在中心，點 p 變形後在 s·p + (x, y)。
import { clamp, distance, midpoint, type Pt } from '../../ui/pinchZoom.ts';

export type View = { scale: number; x: number; y: number };

export const HOME: View = { scale: 1, x: 0, y: 0 };
export const MAX_ZOOM = 3;
// 手指還沒放開時可以捏得比原本小一點，放開彈回
const MIN_PINCH = 0.5;
// 手指移動超過這個距離就不算點
export const TAP_SLOP = 8;

/** 成品的邊緣最多拖到原本大小時那塊區域的邊（width、height 是原本大小） */
export function clampView(view: View, width: number, height: number): View {
  if (view.scale < 1) return view;
  const mx = ((view.scale - 1) * width) / 2;
  const my = ((view.scale - 1) * height) / 2;
  return { scale: view.scale, x: clamp(view.x, -mx, mx), y: clamp(view.y, -my, my) };
}

/** 一指拖曳：從手勢開始時的位置移動 */
export function panView(start: View, from: Pt, to: Pt, width: number, height: number): View {
  return clampView({ scale: start.scale, x: start.x + to.x - from.x, y: start.y + to.y - from.y }, width, height);
}

/** 兩指：一開始兩指中心壓著的那一點跟著中心走。一律從手勢開始時算，不逐事件累加 */
export function pinchView(start: View, from: [Pt, Pt], to: [Pt, Pt], width: number, height: number): View {
  const d0 = distance(from[0], from[1]);
  if (d0 < 1) return start;
  const scale = clamp((start.scale * distance(to[0], to[1])) / d0, MIN_PINCH, MAX_ZOOM);
  const m0 = midpoint(from[0], from[1]);
  const m1 = midpoint(to[0], to[1]);
  const k = scale / start.scale;
  return clampView({ scale, x: m1.x - k * (m0.x - start.x), y: m1.y - k * (m0.y - start.y) }, width, height);
}

/** 放開時：比原本小就彈回原本 */
export const settleView = (view: View): View => (view.scale <= 1 ? HOME : view);
