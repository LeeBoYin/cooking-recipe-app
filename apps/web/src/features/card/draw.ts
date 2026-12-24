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
  CARD_MARGIN,
  FOOTER_HEIGHT,
  FULL_BAR,
  STORY_SAFE,
  cardInner,
  dayFrames,
  fileFor,
  fullBoxes,
  gridBoxes,
  mosaicBoxes,
  photoArea,
  type CollagePhoto,
  type DayRow,
  type DayRowFrame,
  type Layout,
} from './collage.ts';
import { CARD_FONT, loadCardFont } from './font.ts';
import { CARD_BODY_LINE, CARD_PIXELS, cookCardPlan, photoBoxes, wrapText, type CardSize, type Rect } from './model.ts';

const INK = '#111111';
const MUTED = '#666666';
const BRAND = '#E2553B';
const FOOTER_GAP = 32;
const RADIUS = 12;

export type PhotoSource = ImageBitmap;

function canvasFor(size: CardSize): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; inner: Rect } {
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

const font = (ctx: CanvasRenderingContext2D, px: number) => {
  ctx.font = `${px}px ${CARD_FONT}`;
};

// y 是這一行的上緣，lineHeight 內置中
function line(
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

// 置中裁切填滿框，預設圓角
function photo(ctx: CanvasRenderingContext2D, image: PhotoSource, box: Rect, radius = RADIUS) {
  const scale = Math.max(box.width / image.width, box.height / image.height);
  const sw = box.width / scale;
  const sh = box.height / scale;
  ctx.save();
  ctx.beginPath();
  const { x, y, width: w, height: h } = box;
  const r = Math.min(radius, w / 2, h / 2);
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

// 字標「煮啥」（高 48px），火苗一律 brand
function wordmark(ctx: CanvasRenderingContext2D, x: number, y: number, color: string) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(FOOTER_HEIGHT / 32, FOOTER_HEIGHT / 32);
  ctx.save();
  applyTransform(ctx, WORDMARK_GLYPH_TRANSFORM);
  const glyph = new Path2D(WORDMARK_GLYPH);
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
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
function footer(ctx: CanvasRenderingContext2D, inner: Rect, host: string) {
  const right = inner.x + inner.width;
  const top = inner.y + inner.height - FOOTER_HEIGHT;
  wordmark(ctx, right - MARK_WIDTH, top, INK);
  font(ctx, 24);
  line(ctx, host, right - MARK_WIDTH - 16, top + 12, 32, MUTED, 'right');
}

// 手繪底線（和介紹圖卡同一條）
function underline(ctx: CanvasRenderingContext2D, centerX: number, y: number, width: number) {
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
function oneLine(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  return wrapText(text.replace(/\s+/g, ' ').trim(), maxWidth, 1, (s) => ctx.measureText(s).width)[0] ?? '';
}

const toJpeg = (canvas: HTMLCanvasElement) =>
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
function fitFont(ctx: CanvasRenderingContext2D, text: string, px: number, maxWidth: number, floor: number) {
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
  const area = photoArea(card.layout, card.size);

  let boxes: Rect[];
  let names: Rect[] | null = null;
  let days: DayRowFrame[] = [];
  if (card.layout === 'mosaic') boxes = mosaicBoxes(card.placed, area);
  else if (card.layout === 'full') boxes = fullBoxes(card.placed.length, area);
  else if (card.layout === 'grid') ({ boxes, names } = gridBoxes(card.placed.length, area));
  else {
    days = dayFrames(rows.map((r) => r.photos.length), area);
    boxes = days.flatMap((d) => d.boxes);
  }

  const images = await Promise.all(card.placed.map((p, i) => card.load(fileFor(p, boxes[i]!, card.layout))));
  images.forEach((image, i) => photo(ctx, image, boxes[i]!, card.layout === 'full' ? 0 : RADIUS));

  let title: Rect;
  if (card.layout === 'full') {
    title = fullBar(ctx, card, area);
  } else {
    const centerX = inner.x + inner.width / 2;
    font(ctx, 56);
    const text = oneLine(ctx, card.title, inner.width);
    line(ctx, text, centerX, inner.y, 72, INK, 'center');
    const width = ctx.measureText(text).width;
    underline(ctx, centerX, inner.y + 76, width);
    font(ctx, 32);
    line(ctx, card.date, centerX, inner.y + 108, 44, MUTED, 'center');
    title = titleHit(centerX, inner.y, width, 72);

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
  }

  return {
    blob: await toJpeg(canvas),
    hits: { photos: card.placed.map((p, i) => ({ id: p.id, rect: boxes[i]! })), title },
  };
}

// 滿版下面的黑底：左邊標題與日期，右邊字標（上）與網址（下）。限時動態最下面 160px 留給 IG 的介面
function fullBar(ctx: CanvasRenderingContext2D, card: FootprintCard, area: Rect): Rect {
  const { width } = CARD_PIXELS[card.size];
  const top = area.y + area.height;
  const barHeight = FULL_BAR[card.size];
  ctx.fillStyle = INK;
  ctx.fillRect(0, top, width, barHeight);
  const middle = top + (barHeight - (card.size === 'story' ? STORY_SAFE : 0)) / 2;

  font(ctx, 24);
  const right = width - CARD_MARGIN;
  const side = Math.max(ctx.measureText(card.host).width, MARK_WIDTH);
  line(ctx, card.host, right, middle + 8, 32, 'rgba(255,255,255,0.7)', 'right');
  wordmark(ctx, right - MARK_WIDTH, middle - 48, '#FFFFFF');

  const room = width - CARD_MARGIN * 2 - side - 24;
  font(ctx, 56);
  const text = oneLine(ctx, card.title, room);
  line(ctx, text, CARD_MARGIN, middle - 56, 72, '#FFFFFF');
  const titleWidth = ctx.measureText(text).width;
  font(ctx, 28);
  line(ctx, card.date, CARD_MARGIN, middle + 16, 40, 'rgba(255,255,255,0.7)');
  return titleHit(CARD_MARGIN + titleWidth / 2, middle - 56, titleWidth, 72);
}

export interface CookCard {
  size: CardSize;
  title: string;
  subtitle: string;
  date: string;
  // 空字串就不放
  body: string;
  host: string;
  // 有幾張可以放；picked：是不是自己挑的
  photos: number;
  picked: boolean;
  // 前 count 張照片，第一張是大圖
  load: (count: number) => Promise<PhotoSource[]>;
}

// 回傳成品與實際放了幾張（「選照片」打開時預先勾這幾張）
export async function drawCookCard(card: CookCard): Promise<{ blob: Blob; count: number }> {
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
  const images = await card.load(count);

  const textHeight = fixed - 32 + body.length * CARD_BODY_LINE;
  // 限時動態與多張照片：文字以外全給照片，上下不留白
  const fill = card.size === 'story' || count > 1;
  // 直式貼文單張：寬度滿版、高度照原本比例，最多圖卡的 60%，也要留得下文字，整塊上下置中
  const photoHeight = fill
    ? available - 32 - textHeight
    : Math.floor(Math.min((inner.width * images[0]!.height) / images[0]!.width, canvas.height * 0.6, available - 32 - textHeight));
  let y = fill ? inner.y : inner.y + Math.max(0, Math.floor((available - photoHeight - 32 - textHeight) / 2));
  photoBoxes(count, { x: inner.x, y, width: inner.width, height: photoHeight }).forEach((box, i) => photo(ctx, images[i]!, box));
  y += photoHeight + 32;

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
  return { blob: await toJpeg(canvas), count };
}

// 照片從簽名網址抓成 blob 再解碼
export async function loadBitmap(url: string): Promise<PhotoSource> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`photo ${res.status}`);
  return createImageBitmap(await res.blob());
}
