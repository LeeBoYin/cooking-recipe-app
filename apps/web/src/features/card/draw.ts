// 在手機上用 Canvas 畫料理足跡與紀錄圖卡（04 ADR-07、17 第七節〈料理足跡與紀錄圖卡的成品〉）。
// 白底黑字，深色模式也一樣，所以顏色寫死在這裡，不讀主題。
// 照片先抓成 blob 再 createImageBitmap，畫布不會變成跨網域而不能輸出。
import {
  WORDMARK_FLAME,
  WORDMARK_FLAME_TRANSFORM,
  WORDMARK_GLYPH,
  WORDMARK_GLYPH_STROKE,
  WORDMARK_GLYPH_TRANSFORM,
} from '../../ui/wordmarkPaths.ts';
import {
  FOOTER_HEIGHT,
  cardInner,
  dayFrames,
  fileFor,
  gridBoxes,
  mosaicBoxes,
  photoArea,
  type CollagePhoto,
  type DayRow,
  type DayRowFrame,
  type Layout,
} from './collage.ts';
import { CARD_FONT, loadCardFont } from './font.ts';
import {
  CARD_BODY_LINE,
  CARD_PIXELS,
  cookCardPlan,
  photoBoxes,
  wrapText,
  type CardSize,
  type Rect,
} from './model.ts';

export const INK = '#111111';
export const MUTED = '#666666';
export const BRAND = '#E2553B';
const FOOTER_GAP = 32;
const RADIUS = 12;

export type PhotoSource = ImageBitmap;

export function canvasFor(size: CardSize): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; inner: Rect } {
  const { width, height } = CARD_PIXELS[size];
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('no canvas context');
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);
  ctx.imageSmoothingQuality = 'high';
  return { canvas, ctx, inner: cardInner(size) };
}

export const font = (ctx: CanvasRenderingContext2D, px: number) => {
  ctx.font = `${px}px ${CARD_FONT}`;
};

// y 是這一行的上緣，lineHeight 內置中
export function line(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  lineHeight: number,
  color: string,
  align: CanvasTextAlign = 'left',
) {
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y + lineHeight / 2);
}

// 置中裁切填滿框，圓角
export function photo(ctx: CanvasRenderingContext2D, image: PhotoSource, box: Rect) {
  const scale = Math.max(box.width / image.width, box.height / image.height);
  const sw = box.width / scale;
  const sh = box.height / scale;
  ctx.save();
  ctx.beginPath();
  const { x, y, width: w, height: h } = box;
  const r = Math.min(RADIUS, w / 2, h / 2);
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
  ctx.clip();
  ctx.drawImage(image, (image.width - sw) / 2, (image.height - sh) / 2, sw, sh, x, y, w, h);
  ctx.restore();
}

// SVG 的 transform 字串（只用到 translate、rotate、scale）套到畫布上
function applyTransform(ctx: CanvasRenderingContext2D, value: string) {
  for (const [, name, args] of value.matchAll(/(translate|rotate|scale)\(([^)]*)\)/g)) {
    const [a = 0, b] = (args ?? '').trim().split(/[\s,]+/).map(Number);
    if (name === 'translate') ctx.translate(a, b ?? 0);
    else if (name === 'rotate') ctx.rotate((a * Math.PI) / 180);
    else ctx.scale(a, b ?? a);
  }
}

const MARK_WIDTH = (FOOTER_HEIGHT * 81) / 32;

// 字標「煮啥」（高 48px），火苗是 brand
function wordmark(ctx: CanvasRenderingContext2D, x: number, y: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(FOOTER_HEIGHT / 32, FOOTER_HEIGHT / 32);
  ctx.save();
  applyTransform(ctx, WORDMARK_GLYPH_TRANSFORM);
  const glyph = new Path2D(WORDMARK_GLYPH);
  ctx.fillStyle = INK;
  ctx.strokeStyle = INK;
  ctx.lineWidth = WORDMARK_GLYPH_STROKE;
  ctx.lineJoin = 'round';
  ctx.fill(glyph);
  ctx.stroke(glyph);
  ctx.restore();
  applyTransform(ctx, WORDMARK_FLAME_TRANSFORM);
  ctx.fillStyle = BRAND;
  ctx.fill(new Path2D(WORDMARK_FLAME));
  ctx.restore();
}

// 右下角：網址在左、字標在右
export function footer(ctx: CanvasRenderingContext2D, inner: Rect, host: string) {
  const right = inner.x + inner.width;
  const top = inner.y + inner.height - FOOTER_HEIGHT;
  wordmark(ctx, right - MARK_WIDTH, top);
  font(ctx, 24);
  line(ctx, host, right - MARK_WIDTH - 16, top + 12, 32, MUTED, 'right');
}

// 手繪底線（和介紹圖卡同一條）
export function underline(ctx: CanvasRenderingContext2D, centerX: number, y: number, width: number) {
  ctx.save();
  ctx.translate(centerX - width / 2, y);
  ctx.scale(width / 480, 1);
  ctx.strokeStyle = BRAND;
  ctx.lineWidth = 7;
  ctx.lineCap = 'round';
  ctx.stroke(new Path2D('M6 15 C 70 5, 120 20, 190 11 S 320 5, 380 13 S 450 18, 474 8'));
  ctx.restore();
}

// 一行放不下就截斷加「…」
export function oneLine(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  return wrapText(text.replace(/\s+/g, ' ').trim(), maxWidth, 1, (s) => ctx.measureText(s).width)[0] ?? '';
}

export const toJpeg = (canvas: HTMLCanvasElement) =>
  new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('toBlob failed'))), 'image/jpeg', 0.9);
  });

export interface FootprintHits {
  // 圖上每張照片與標題的位置（成品的像素），畫面上在這些位置疊按鈕
  photos: { id: string; rect: Rect }[];
  title: Rect;
}

export interface FootprintCard {
  size: CardSize;
  layout: Layout;
  // 這個版型的第幾種排法
  arrangement: number;
  // 圖上的照片，照圖上的順序
  placed: CollagePhoto[];
  // 只有「日子」有
  rows: DayRow[] | null;
  title: string;
  date: string;
  host: string;
  rowLabel: (row: DayRow) => string;
  yearLabel: (year: number) => string;
  load: (path: string) => Promise<PhotoSource>;
}

// 一行放得下的最大字級；縮到 floor 還放不下就照那個字級畫
export function fitFont(ctx: CanvasRenderingContext2D, text: string, px: number, maxWidth: number, floor: number) {
  font(ctx, px);
  const width = ctx.measureText(text).width;
  if (width > maxWidth) font(ctx, Math.max(floor, Math.floor((px * maxWidth) / width)));
}

// 標題可以點的範圍：字的寬度再往外一點
function titleHit(centerX: number, y: number, width: number, height: number): Rect {
  const w = Math.max(width + 48, 240);
  return { x: Math.round(centerX - w / 2), y: y - 16, width: Math.round(w), height: height + 32 };
}

export async function drawFootprint(card: FootprintCard): Promise<{ blob: Blob; hits: FootprintHits }> {
  const rows = card.rows ?? [];
  await loadCardFont(
    [
      card.title,
      card.date,
      card.host,
      '…',
      ...card.placed.map((p) => p.title),
      ...rows.flatMap((r) => [card.rowLabel(r), card.yearLabel(Number(r.key.slice(0, 4)))]),
    ].join(''),
  );
  const { canvas, ctx, inner } = canvasFor(card.size);
  const area = photoArea(card.size);

  let boxes: Rect[];
  let names: Rect[] | null = null;
  let days: DayRowFrame[] = [];
  if (card.layout === 'mosaic') boxes = mosaicBoxes(card.placed, area, card.arrangement);
  else if (card.layout === 'grid') ({ boxes, names } = gridBoxes(card.placed.length, area, card.arrangement));
  else {
    days = dayFrames(rows.map((r) => r.photos.length), area);
    boxes = days.flatMap((d) => d.boxes);
  }

  const images = await Promise.all(card.placed.map((p, i) => card.load(fileFor(p, boxes[i]!))));
  images.forEach((image, i) => photo(ctx, image, boxes[i]!));

  const centerX = inner.x + inner.width / 2;
  font(ctx, 56);
  const heading = oneLine(ctx, card.title, inner.width);
  line(ctx, heading, centerX, inner.y, 72, INK, 'center');
  const width = ctx.measureText(heading).width;
  underline(ctx, centerX, inner.y + 76, width);
  font(ctx, 32);
  line(ctx, card.date, centerX, inner.y + 108, 44, MUTED, 'center');

  if (names) {
    font(ctx, 28);
    names.forEach((at, i) => line(ctx, oneLine(ctx, card.placed[i]!.title, at.width), at.x + at.width / 2, at.y, at.height, INK, 'center'));
  }
  const spansYears = new Set(rows.map((r) => r.key.slice(0, 4))).size > 1;
  let next = 0;
  days.forEach(({ label, name }, i) => {
    const row = rows[i]!;
    const year = row.key.slice(0, 4);
    // 跨年時，每一年最上面那一列多寫年份
    const showYear = spansYears && rows[i - 1]?.key.slice(0, 4) !== year;
    const middle = label.y + label.height / 2;
    if (showYear) {
      font(ctx, 24);
      line(ctx, card.yearLabel(Number(year)), label.x, middle - 36, 32, MUTED);
    }
    const text = card.rowLabel(row);
    fitFont(ctx, text, 32, label.width, 24);
    line(ctx, text, label.x, showYear ? middle - 4 : middle - 22, 44, INK);
    if (name) {
      font(ctx, 28);
      const lines = wrapText(card.placed[next]!.title.replace(/\s+/g, ' ').trim(), name.width, 2, (s) => ctx.measureText(s).width);
      lines.forEach((l, j) => line(ctx, l, name.x, middle - (lines.length * 38) / 2 + j * 38, 38, INK));
    }
    next += row.photos.length;
  });
  footer(ctx, inner, card.host);

  return {
    blob: await toJpeg(canvas),
    hits: {
      photos: card.placed.map((p, i) => ({ id: p.id, rect: boxes[i]! })),
      title: titleHit(centerX, inner.y, width, 72),
    },
  };
}

export interface CookCard {
  size: CardSize;
  title: string;
  subtitle: string;
  date: string;
  // 空字串就不放
  body: string;
  // 選了「只有圖」
  onlyPhoto: boolean;
  host: string;
  // 有幾張可以放；picked：是不是自己挑的
  photos: number;
  picked: boolean;
  // 前面幾張照片（和框一樣多），第一張是大圖
  load: (boxes: Rect[]) => Promise<PhotoSource[]>;
}

// 直式貼文單張的照片最多佔圖卡多高
const MOST_WITH_TEXT = 0.6;
const MOST_ONLY_PHOTO = 0.75;

// 照片在上、字在下。回傳成品與放了照片的位置（照圖上的順序）
export async function drawCookCard(card: CookCard): Promise<{ blob: Blob; boxes: Rect[] }> {
  await loadCardFont([card.title, card.subtitle, card.date, card.body, card.host, '…'].join(''));
  const { canvas, ctx, inner } = canvasFor(card.size);
  const measure = (s: string) => ctx.measureText(s).width;
  font(ctx, 56);
  const title = wrapText(card.title, inner.width, 2, measure);
  font(ctx, 32);
  const subtitle = card.subtitle ? oneLine(ctx, card.subtitle, inner.width) : '';

  const available = inner.height - FOOTER_HEIGHT - FOOTER_GAP;
  const fixed = 32 + title.length * 72 + (subtitle ? 44 : 0) + 8 + 40 + (card.body ? 16 : 0);
  font(ctx, 30);
  const bodyLines = card.body ? wrapText(card.body, inner.width, Infinity, measure).length : 0;
  const { count, bodyMax } = cookCardPlan({ size: card.size, available, fixed, bodyLines, photos: card.photos, picked: card.picked });
  const body = card.body ? wrapText(card.body, inner.width, bodyMax, measure) : [];

  const textHeight = fixed - 32 + body.length * CARD_BODY_LINE;
  // 限時動態與多張照片：文字以外全給照片，上下不留白
  const fill = card.size === 'story' || count > 1;
  // 直式貼文單張：寬度滿版、高度照原本比例，有上限，也要留得下文字，整塊上下置中。
  // 要知道照片的比例，所以先照最高的框抓照片
  const share = card.onlyPhoto ? MOST_ONLY_PHOTO : MOST_WITH_TEXT;
  const most = Math.floor(Math.min(canvas.height * share, available - 32 - textHeight));
  const area = { x: inner.x, y: inner.y, width: inner.width, height: fill ? available - 32 - textHeight : most };
  const images = await card.load(photoBoxes(count, area));
  if (!fill) {
    area.height = Math.floor(Math.min((inner.width * images[0]!.height) / images[0]!.width, most));
    area.y = inner.y + Math.max(0, Math.floor((available - area.height - 32 - textHeight) / 2));
  }
  const boxes = photoBoxes(count, area);
  boxes.forEach((box, i) => photo(ctx, images[i]!, box));
  let y = area.y + area.height + 32;

  font(ctx, 56);
  for (const text of title) {
    line(ctx, text, inner.x, y, 72, INK);
    y += 72;
  }
  if (subtitle) {
    font(ctx, 32);
    line(ctx, subtitle, inner.x, y, 44, MUTED);
    y += 44;
  }
  y += 8;
  font(ctx, 28);
  line(ctx, card.date, inner.x, y, 40, MUTED);
  y += 40 + 16;
  font(ctx, 30);
  for (const text of body) {
    line(ctx, text, inner.x, y, CARD_BODY_LINE, INK);
    y += CARD_BODY_LINE;
  }

  footer(ctx, inner, card.host);
  return { blob: await toJpeg(canvas), boxes };
}

// 照片從簽名網址抓成 blob 再解碼
export async function loadBitmap(url: string): Promise<PhotoSource> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`photo ${res.status}`);
  return createImageBitmap(await res.blob());
}
