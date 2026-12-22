// 大頭貼裁切的計算（純函式，方便測試）。算法在 cropMath.ts，和整篇照片的裁切共用；
// 大頭貼的框是正方形（圓框），縮放 1 倍＝照片短邊剛好填滿圓框（不會露出空白），最多放大 5 倍。
import {
  MIN_ZOOM,
  clampState as clampGeneric,
  clampZoom as clampZoomGeneric,
  cropRect as cropRectGeneric,
  frameSize,
  initialState,
  pan as panGeneric,
  pinch as pinchGeneric,
  zoomAt as zoomAtGeneric,
  type CropGeometry,
  type CropState,
  type Fingers,
} from './cropMath.ts';
import type { Crop } from './sizes.ts';

export const AVATAR_SIZE = 400;
export const MAX_ZOOM = 5;
export { MIN_ZOOM, initialState };
export type { CropState, Fingers };

const AVATAR: CropGeometry = { aspect: 1, maxZoom: MAX_ZOOM };

export const clampZoom = (zoom: number) => clampZoomGeneric(AVATAR, zoom);

// 圓框在照片上對到的正方形邊長（照片像素）
export function cropSide(imageW: number, imageH: number, zoom: number): number {
  return frameSize(imageW, imageH, AVATAR, zoom).width;
}

// 拖曳或縮放後，確保正方形不超出照片
export const clampState = (imageW: number, imageH: number, s: CropState): CropState => clampGeneric(imageW, imageH, AVATAR, s);

export const pan = (imageW: number, imageH: number, s: CropState, frame: number, dx: number, dy: number): CropState =>
  panGeneric(imageW, imageH, AVATAR, s, frame, dx, dy);

// 兩指手勢：從開始時的狀態算出縮放＋平移後的狀態
export const pinch = (imageW: number, imageH: number, start: CropState, frame: number, from: Fingers, to: Fingers): CropState =>
  pinchGeneric(imageW, imageH, AVATAR, start, frame, from, to);

// 以圓框內某一點（相對圓框中心的畫面像素）為不動點縮放
export const zoomAt = (
  imageW: number,
  imageH: number,
  s: CropState,
  frame: number,
  zoom: number,
  anchorX = 0,
  anchorY = 0,
): CropState => zoomAtGeneric(imageW, imageH, AVATAR, s, frame, zoom, anchorX, anchorY);

// 要從照片切下來的正方形（照片像素，整數）
export const cropRect = (imageW: number, imageH: number, s: CropState): Crop => cropRectGeneric(imageW, imageH, AVATAR, s);
