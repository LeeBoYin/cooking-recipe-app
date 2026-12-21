// 把 filter.ts 接到 canvas：分析一張照片、把濾鏡套到畫布上。
import { analyzePhoto, applyFilter, type CorrectionParams, type FilterTable, type PhotoAnalysis } from './filter.ts';
import { PHOTO_SIZES, fitLongEdge } from './sizes.ts';

function context(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('canvas_unavailable');
  return ctx;
}

// 分析整張照片（不是裁切後的）。一律先縮到 400px；
// 同一張照片的預覽與輸出要共用同一份結果，不要各自重算。
export function analyzeImage(image: CanvasImageSource, width: number, height: number, params?: CorrectionParams): PhotoAnalysis {
  const size = fitLongEdge(width, height, PHOTO_SIZES.thumb);
  const canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  const ctx = context(canvas);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, 0, 0, size.width, size.height);
  return analyzePhoto(ctx.getImageData(0, 0, size.width, size.height), params);
}

// 直接改寫畫布上的像素。預覽用兩層：下面是「自動」的結果，上面是濾鏡強度 100 的結果，
// 用上面那層的透明度表示強度，拉的時候不重算；輸出時帶實際的強度，結果和預覽一樣
export function filterCanvas(canvas: HTMLCanvasElement, table: FilterTable, strength = 100): void {
  if (table.identity) return;
  const ctx = context(canvas);
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
  applyFilter(pixels.data, table, strength);
  ctx.putImageData(pixels, 0, 0);
}
