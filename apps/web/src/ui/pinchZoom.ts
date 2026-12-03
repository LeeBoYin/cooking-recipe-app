// 照片兩指放大的計算（純函式，不碰 DOM）。
// 變形用 transform-origin 在照片中心：點 p 變形後的位置 = c + s·(p − c) + t。

export type Pt = { x: number; y: number };
export type Box = { left: number; top: number; width: number; height: number };
export type PinchTransform = { scale: number; tx: number; ty: number };

export const MIN_SCALE = 1;
export const MAX_SCALE = 4;
// 放到這個倍數時背景最暗
const DARKEST_AT = 2.5;
const MAX_DIM = 0.75;

export function distance(a: Pt, b: Pt): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function midpoint(a: Pt, b: Pt): Pt {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

export function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

// 兩指從 start 變成 now：倍數 = 距離比（不縮小到比原圖小），
// 位移讓「一開始兩指中心壓著的那一點」跟著現在的中心走。
export function pinchTransform(box: Box, start: [Pt, Pt], now: [Pt, Pt]): PinchTransform {
  const d0 = distance(start[0], start[1]);
  if (d0 < 1) return { scale: 1, tx: 0, ty: 0 };
  const scale = clamp(distance(now[0], now[1]) / d0, MIN_SCALE, MAX_SCALE);
  const m0 = midpoint(start[0], start[1]);
  const m1 = midpoint(now[0], now[1]);
  const cx = box.left + box.width / 2;
  const cy = box.top + box.height / 2;
  return {
    scale,
    tx: m1.x - cx - scale * (m0.x - cx),
    ty: m1.y - cy - scale * (m0.y - cy),
  };
}

// 背景變暗的程度：原大小不暗，放得越大越暗，最多 MAX_DIM。
export function backdropOpacity(scale: number): number {
  return clamp((scale - 1) / (DARKEST_AT - 1), 0, 1) * MAX_DIM;
}

export function transformCss(t: PinchTransform): string {
  return `translate(${t.tx}px, ${t.ty}px) scale(${t.scale})`;
}
