// 調色接到 canvas：預覽、縮圖與輸出都從這裡走（02 H〈編輯照片〉、04 ADR-06 第 6 點）。
// 這個檔連同濾鏡的運算只在需要時才載入（動態 import），不放進啟動時下載的檔案。
//
// 分析一律用整張、沒裁切的照片縮成 400px 來算，預覽與輸出共用同一份做法，調整裁切不會讓顏色改變。
import { applyFilter, buildFilter, type PhotoAnalysis, type PhotoFilter } from './filter.ts';
import { analyzeImage } from './filterCanvas.ts';
import { fitLongEdge, type Crop } from './sizes.ts';

export type { PhotoFilter };
export const TILE_PX = 104; // 濾鏡預覽的格子：52px 的 2 倍

// 讀成 ImageBitmap。用 fetch 而不是 <img crossOrigin>：同一個網址先被沒有 CORS 的 <img> 快取過時，
// 瀏覽器可能拿快取的回應來擋 CORS 請求；失敗就略過快取再抓一次
export async function fetchBitmap(url: string, signal?: AbortSignal): Promise<ImageBitmap> {
  let res: Response;
  try {
    res = await fetch(url, { signal });
  } catch (e) {
    if (signal?.aborted) throw e;
    res = await fetch(url, { signal, cache: 'reload' });
  }
  if (!res.ok) throw new Error('image_unavailable');
  const blob = await res.blob();
  return createImageBitmap(blob, { imageOrientation: 'from-image' });
}

// 同一張照片的分析只算一次（用照片 ID 記住，列表與編輯畫面共用）；很小的物件，記最近用過的 60 張
const analyses = new Map<string, PhotoAnalysis>();
export function analysisFor(id: string, bitmap: ImageBitmap): PhotoAnalysis {
  const hit = analyses.get(id);
  if (hit) {
    analyses.delete(id);
    analyses.set(id, hit);
    return hit;
  }
  const made = analyzeImage(bitmap, bitmap.width, bitmap.height);
  analyses.set(id, made);
  if (analyses.size > 60) analyses.delete(analyses.keys().next().value as string);
  return made;
}
export const forgetAnalysis = (id: string) => void analyses.delete(id);

export function newCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return canvas;
}

// 用完把 canvas 的記憶體還回去（iPhone 對 canvas 的總量有上限）
export function releaseCanvas(canvas: HTMLCanvasElement | null | undefined): void {
  if (!canvas) return;
  canvas.width = 0;
  canvas.height = 0;
}

function draw(bitmap: ImageBitmap, region: Crop, width: number, height: number): HTMLCanvasElement {
  const canvas = newCanvas(width, height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('canvas_unavailable');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, region.x, region.y, region.width, region.height, 0, 0, canvas.width, canvas.height);
  return canvas;
}

function filterPixels(canvas: HTMLCanvasElement, analysis: PhotoAnalysis, filter: PhotoFilter, strength: number): void {
  const table = buildFilter(analysis, filter);
  if (table.identity) return;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('canvas_unavailable');
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
  applyFilter(pixels.data, table, strength);
  ctx.putImageData(pixels, 0, 0);
}

// 整張照片畫成一層（長邊不超過 maxEdge、不放大）：編輯畫面的大圖用。
// 預覽疊兩層：下面是「自動」（校正做滿）、上面是該濾鏡強度 100，用上面那層的透明度表示強度
export function renderLayer(bitmap: ImageBitmap, analysis: PhotoAnalysis, filter: PhotoFilter, maxEdge: number): HTMLCanvasElement {
  const size = fitLongEdge(bitmap.width, bitmap.height, maxEdge);
  const canvas = draw(bitmap, { x: 0, y: 0, width: bitmap.width, height: bitmap.height }, size.width, size.height);
  filterPixels(canvas, analysis, filter, 100);
  return canvas;
}

// 照片裡的某一塊畫成 width×height 的 canvas 並調色（縮圖、濾鏡預覽的格子）：用實際的強度一次算好
export function renderRegion(
  bitmap: ImageBitmap,
  analysis: PhotoAnalysis,
  region: Crop,
  width: number,
  height: number,
  filter: PhotoFilter,
  strength: number,
): HTMLCanvasElement {
  const canvas = draw(bitmap, region, width, height);
  filterPixels(canvas, analysis, filter, strength);
  return canvas;
}

// 輸出：裁好的那一塊（長邊最多 1600px）調色後交給 renderVariants 產生三種尺寸。分析用整張照片
export function renderLooked(bitmap: ImageBitmap, rect: Crop, filter: PhotoFilter, strength = 100): HTMLCanvasElement {
  const analysis = analyzeImage(bitmap, bitmap.width, bitmap.height);
  const size = fitLongEdge(Math.round(rect.width), Math.round(rect.height), 1600);
  return renderRegion(bitmap, analysis, rect, size.width, size.height, filter, strength);
}
