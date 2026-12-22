// 裁切的計算（純函式，方便測試）。大頭貼（正方形）與整篇共用比例的照片（直 4:5、方 1:1、橫 4:3）共用這一份。
// 框是 aspect（寬 ÷ 高）的長方形；縮放 1 倍＝框在照片裡能放的最大範圍（不會露出空白）。
// 狀態用「框的中心對到照片的哪個點（照片像素）」＋縮放倍數表示，換框的大小時狀態不用重算。
import type { Crop } from './sizes.ts';

export type CropGeometry = {
  aspect: number; // 框的寬 ÷ 高
  maxZoom: number; // 最多放大幾倍
};

export type CropState = { cx: number; cy: number; zoom: number };

export const MIN_ZOOM = 1;

export const clampZoom = (g: CropGeometry, zoom: number) => Math.min(g.maxZoom, Math.max(MIN_ZOOM, zoom));

// 縮放 1 倍時，框在照片上對到的範圍（照片像素）：能放進照片的最大一塊
export function baseSize(imageW: number, imageH: number, aspect: number): { width: number; height: number } {
  return imageW / imageH > aspect
    ? { width: imageH * aspect, height: imageH }
    : { width: imageW, height: imageW / aspect };
}

// 框在照片上對到的範圍（照片像素，還沒取整數）
export function frameSize(imageW: number, imageH: number, g: CropGeometry, zoom: number): { width: number; height: number } {
  const base = baseSize(imageW, imageH, g.aspect);
  const z = clampZoom(g, zoom);
  return { width: base.width / z, height: base.height / z };
}

// 拖曳或縮放後，確保框不超出照片
export function clampState(imageW: number, imageH: number, g: CropGeometry, s: CropState): CropState {
  const zoom = clampZoom(g, s.zoom);
  const size = frameSize(imageW, imageH, g, zoom);
  const halfW = size.width / 2;
  const halfH = size.height / 2;
  return {
    zoom,
    cx: Math.min(imageW - halfW, Math.max(halfW, s.cx)),
    cy: Math.min(imageH - halfH, Math.max(halfH, s.cy)),
  };
}

export function initialState(imageW: number, imageH: number): CropState {
  return { cx: imageW / 2, cy: imageH / 2, zoom: MIN_ZOOM };
}

// 手指在畫面上移動 dx、dy（畫面像素）→ 照片要跟著移動，所以框的中心反方向移動。frame 是框在畫面上的寬
export function pan(imageW: number, imageH: number, g: CropGeometry, s: CropState, frame: number, dx: number, dy: number): CropState {
  const perPixel = frameSize(imageW, imageH, g, s.zoom).width / frame;
  return clampState(imageW, imageH, g, { ...s, cx: s.cx - dx * perPixel, cy: s.cy - dy * perPixel });
}

// 以框內某一點（相對框中心的畫面像素）為不動點縮放
export function zoomAt(
  imageW: number,
  imageH: number,
  g: CropGeometry,
  s: CropState,
  frame: number,
  zoom: number,
  anchorX = 0,
  anchorY = 0,
): CropState {
  const next = clampZoom(g, zoom);
  const before = frameSize(imageW, imageH, g, s.zoom).width / frame;
  const after = frameSize(imageW, imageH, g, next).width / frame;
  return clampState(imageW, imageH, g, {
    zoom: next,
    cx: s.cx + anchorX * (before - after),
    cy: s.cy + anchorY * (before - after),
  });
}

// 兩指的位置：中點（相對框中心的畫面像素）與兩指距離
export type Fingers = { x: number; y: number; distance: number };

// 兩指手勢：開始時中點底下的那一點跟著中點走；倍數＝開始的倍數 × 兩指距離的比例。
// 一律從手勢開始時的狀態算，不逐事件累加：兩根手指的事件是分開到的，距離會一下變大一下變回來，
// 一次一次乘上去、中間又被上下限切掉的話，倍數會越滑越偏
export function pinch(imageW: number, imageH: number, g: CropGeometry, start: CropState, frame: number, from: Fingers, to: Fingers): CropState {
  const s = clampState(imageW, imageH, g, start);
  const zoom = clampZoom(g, from.distance > 0 ? (s.zoom * to.distance) / from.distance : s.zoom);
  const before = frameSize(imageW, imageH, g, s.zoom).width / frame;
  const after = frameSize(imageW, imageH, g, zoom).width / frame;
  return clampState(imageW, imageH, g, { zoom, cx: s.cx + from.x * before - to.x * after, cy: s.cy + from.y * before - to.y * after });
}

// 要從照片切下來的範圍（照片像素，整數）
export function cropRect(imageW: number, imageH: number, g: CropGeometry, s: CropState): Crop {
  const c = clampState(imageW, imageH, g, s);
  const size = frameSize(imageW, imageH, g, c.zoom);
  const width = Math.max(1, Math.min(Math.round(size.width), imageW));
  const height = Math.max(1, Math.min(Math.round(size.height), imageH));
  return {
    x: Math.min(imageW - width, Math.max(0, Math.round(c.cx - width / 2))),
    y: Math.min(imageH - height, Math.max(0, Math.round(c.cy - height / 2))),
    width,
    height,
  };
}
