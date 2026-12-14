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
import { CARD_FONT, loadCardFont } from './font.ts';
import {
  CARD_BODY_LINE,
  CARD_PIXELS,
  GAP,
  MONTH_LABEL_WIDTH,
  cookCardPlan,
  gridLayout,
  photoBoxes,
  timelineLayout,
  timelineRows,
  wrapText,
  type CardSize,
  type FootprintDish,
  type Layout,
  type Rect,
} from './model.ts';

const INK = '#111111';
const MUTED = '#666666';
const BRAND = '#E2553B';
const MARGIN = 64;
// 限時動態上下各多留給 IG 的介面
const STORY_SAFE = 160;
const FOOTER_HEIGHT = 48;
const FOOTER_GAP = 32;
const RADIUS = 12;
// 格子比這個大就要 1080px 那一份照片，否則用 400px
export const THUMB_CELL = 400;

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
  const safe = size === 'story' ? STORY_SAFE : 0;
  return { canvas, ctx, inner: { x: MARGIN, y: MARGIN + safe, width: width - MARGIN * 2, height: height - (MARGIN + safe) * 2 } };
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

// 置中裁切填滿框，圓角
function photo(ctx: CanvasRenderingContext2D, image: PhotoSource, box: Rect) {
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

// 右下角：網址在左、字標「煮啥」在右（高 48px）
function footer(ctx: CanvasRenderingContext2D, inner: Rect, host: string) {
  const markWidth = (FOOTER_HEIGHT * 81) / 32;
  const right = inner.x + inner.width;
  const top = inner.y + inner.height - FOOTER_HEIGHT;
  ctx.save();
  ctx.translate(right - markWidth, top);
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
  font(ctx, 24);
  line(ctx, host, right - markWidth - 16, top + 12, 32, MUTED, 'right');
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

export interface FootprintCard {
  size: CardSize;
  layout: Layout;
  dishes: FootprintDish[];
  title: string;
  date: string;
  host: string;
  monthLabel: (month: number) => string;
  yearLabel: (year: number) => string;
  // cell：照片畫出來多大（px），呼叫端決定用哪一種尺寸的檔案
  load: (dish: FootprintDish, cell: number) => Promise<PhotoSource>;
}

export async function drawFootprint(card: FootprintCard): Promise<Blob> {
  const rows = card.layout === 'timeline' ? timelineRows(card.dishes) : [];
  await loadCardFont(
    [
      card.title,
      card.date,
      card.host,
      '…',
      ...card.dishes.map((d) => d.title),
      ...rows.flatMap((r) => [card.monthLabel(r.month), card.yearLabel(r.year)]),
    ].join(''),
  );
  const { canvas, ctx, inner } = canvasFor(card.size);
  const centerX = inner.x + inner.width / 2;

  let y = inner.y;
  font(ctx, 56);
  line(ctx, card.title, centerX, y, 72, INK, 'center');
  const titleWidth = ctx.measureText(card.title).width;
  y += 76;
  underline(ctx, centerX, y, titleWidth);
  y += 32;
  font(ctx, 32);
  line(ctx, card.date, centerX, y, 44, MUTED, 'center');
  y += 44 + 40;
  const area: Rect = { x: inner.x, y, width: inner.width, height: inner.y + inner.height - FOOTER_HEIGHT - FOOTER_GAP - y };

  if (card.layout === 'grid') {
    const { cell, nameHeight, cells } = gridLayout(card.dishes.length, area);
    const images = await Promise.all(card.dishes.map((d) => card.load(d, cell)));
    card.dishes.forEach((dish, i) => {
      const at = cells[i]!;
      photo(ctx, images[i]!, { x: at.x, y: at.y, width: cell, height: cell });
      if (nameHeight > 0) {
        font(ctx, 28);
        line(ctx, oneLine(ctx, dish.title, cell), at.x + cell / 2, at.y + cell + 8, 40, INK, 'center');
      }
    });
  } else {
    const { cell, left, rowY } = timelineLayout(rows.length, area);
    const images = await Promise.all(rows.map((r) => Promise.all(r.dishes.map((d) => card.load(d, cell)))));
    const spansYears = new Set(rows.map((r) => r.year)).size > 1;
    rows.forEach((row, i) => {
      const top = rowY[i]!;
      // 跨年時，每一年最上面那一列多寫年份
      const showYear = spansYears && rows[i - 1]?.year !== row.year;
      const middle = top + cell / 2;
      if (showYear) {
        font(ctx, 24);
        line(ctx, card.yearLabel(row.year), left, middle - 36, 32, MUTED);
      }
      font(ctx, 36);
      line(ctx, card.monthLabel(row.month), left, showYear ? middle - 4 : middle - 22, 44, INK);
      images[i]!.forEach((image, j) => {
        photo(ctx, image, { x: left + MONTH_LABEL_WIDTH + j * (cell + GAP), y: top, width: cell, height: cell });
      });
    });
  }

  footer(ctx, inner, card.host);
  return toJpeg(canvas);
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
