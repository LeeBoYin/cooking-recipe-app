// 紀錄圖卡的純邏輯（02 L〈料理足跡與紀錄圖卡〉）：版面尺寸、照片版型、換行。料理足跡的在 collage.ts，畫圖在 draw.ts。
import { inlineText } from '@zhusha/core';

export type CardSize = 'post' | 'story';

export const CARD_PIXELS: Record<CardSize, { width: number; height: number }> = {
  post: { width: 1080, height: 1350 },
  story: { width: 1080, height: 1920 },
};

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const GAP = 12;

// ── 紀錄圖卡的照片（17 第七節〈料理足跡與紀錄圖卡的成品〉）──

export const MAX_CARD_PHOTOS = 4;
export const CARD_BODY_LINE = 45;
// 限時動態的照片區最少多高：一張是畫面的 40%；放多張時再高一點，每張才不會太小
const MIN_AREA_ONE = 768;
const MIN_AREA_MANY = 900;
// 直式貼文的心得最多行數
const POST_BODY_LINES = 5;
// 3、4 張時下面那排小圖的高度（4 張時剛好是正方形）
const SMALL_ROW = 309;

export interface CookCardPlan {
  // 放幾張
  count: number;
  // 心得最多幾行
  bodyMax: number;
}

export interface CookCardPlanInput {
  size: CardSize;
  // 照片加文字能用的高度
  available: number;
  // 照片以外、心得以外的高度（間距、菜名、副標題、日期）
  fixed: number;
  // 心得完整放完要幾行
  bodyLines: number;
  // 有幾張可以放：自己挑過的是挑的張數，不然是這筆紀錄的張數
  photos: number;
  picked: boolean;
}

// 自己挑過就照挑的張數放，放不下截心得。沒挑過：直式貼文只放一張；限時動態心得放得完才放多張
export function cookCardPlan({ size, available, fixed, bodyLines, photos, picked }: CookCardPlanInput): CookCardPlan {
  const most = Math.min(photos, MAX_CARD_PHOTOS);
  if (size === 'post') return { count: picked ? most : 1, bodyMax: POST_BODY_LINES };
  const linesWith = (area: number) => Math.floor((available - area - fixed) / CARD_BODY_LINE);
  const count = picked || bodyLines <= linesWith(MIN_AREA_MANY) ? most : 1;
  return { count, bodyMax: linesWith(count > 1 ? MIN_AREA_MANY : MIN_AREA_ONE) };
}

// 照片區依張數切開，不留空格：1 張滿版；2 張上下平分；3、4 張是上面一張大圖加下面一排。
// 另一種排法：2 張左右平分；3、4 張大圖在下面。第一個框一律放第一張（大圖）
export function photoBoxes(count: number, area: Rect, arrangement = 0): Rect[] {
  const { x, y, width, height } = area;
  if (count <= 1) return [area];
  const other = arrangement % 2 === 1;
  if (count === 2) {
    if (other) {
      const left = Math.floor((width - GAP) / 2);
      return [
        { x, y, width: left, height },
        { x: x + left + GAP, y, width: width - left - GAP, height },
      ];
    }
    const top = Math.floor((height - GAP) / 2);
    return [
      { x, y, width, height: top },
      { x, y: y + top + GAP, width, height: height - top - GAP },
    ];
  }
  const row = Math.min(SMALL_ROW, Math.floor((height - GAP) / 3));
  const small = count - 1;
  const each = Math.floor((width - GAP * (small - 1)) / small);
  return [
    { x, y: other ? y + row + GAP : y, width, height: height - row - GAP },
    ...Array.from({ length: small }, (_, i) => ({
      x: x + i * (each + GAP),
      y: other ? y : y + height - row,
      // 除不盡的零頭給最右邊那張
      width: i === small - 1 ? width - i * (each + GAP) : each,
      height: row,
    })),
  ];
}

// ── 紀錄圖卡的滿版：下面的黑底照字數長高 ──

export const FULL_TITLE_LINE = 72;
export const FULL_SUBTITLE_LINE = 44;
export const FULL_DATE_LINE = 40;
export const FULL_BODY_LINES = 3;
export const FULL_PADDING = 40;
export const FULL_FOOTER = 48;

export interface FullCardPlan {
  barHeight: number;
  // 心得最多幾行
  bodyMax: number;
}

/** 黑底的高度：照片至少留圖高的 60%，放不下時先截心得。bottom 是黑底最下面的留白（限時動態是留給 IG 的介面） */
export function fullCardPlan({
  height,
  titleLines,
  subtitle,
  bodyLines,
  bottom,
}: {
  height: number;
  titleLines: number;
  subtitle: boolean;
  // 心得完整放完要幾行；沒放心得是 0
  bodyLines: number;
  bottom: number;
}): FullCardPlan {
  const fixed = FULL_PADDING + titleLines * FULL_TITLE_LINE + (subtitle ? FULL_SUBTITLE_LINE : 0) + 8 + FULL_DATE_LINE + 16 + FULL_FOOTER + bottom;
  const room = Math.floor(height * 0.4) - fixed - (bodyLines > 0 ? 16 : 0);
  const bodyMax = Math.max(0, Math.min(bodyLines, FULL_BODY_LINES, Math.floor(room / CARD_BODY_LINE)));
  return { barHeight: fixed + (bodyMax > 0 ? 16 + bodyMax * CARD_BODY_LINE : 0), bodyMax };
}

// 心得畫到圖上之前：清單行首的符號換成「・」（有序清單的數字留著），頭尾的空行拿掉
export function cardBody(body: string | null): string {
  return inlineText(body ?? '').replace(/^[ \t]*-[ \t]+/gm, '・').trim();
}

// 中文一個字一段；英文與數字整個詞一段，免得從詞中間斷開
const TOKEN = /[A-Za-z0-9'’\-]+[ \t]*|\s|./gu;

// 照寬度換行；超過行數時最後一行結尾換成「…」。measure 回傳文字畫出來的寬度
export function wrapText(text: string, maxWidth: number, maxLines: number, measure: (s: string) => number): string[] {
  const lines: string[] = [];
  let line = '';
  const push = () => {
    lines.push(line.trimEnd());
    line = '';
  };
  const add = (token: string) => {
    if (line !== '' && measure((line + token).trimEnd()) > maxWidth) push();
    if (line === '' && measure(token.trimEnd()) > maxWidth && [...token].length > 1) {
      // 一個詞比一整行還長：一個字一個字放
      for (const ch of token) add(ch);
      return;
    }
    if (line === '' && /^[ \t]+$/.test(token)) return;
    line += token;
  };
  for (const token of text.match(TOKEN) ?? []) {
    if (lines.length > maxLines) break;
    if (token === '\n') push();
    else add(token);
  }
  if (line !== '') push();
  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines);
  const last = [...(kept[maxLines - 1] ?? '')];
  while (last.length > 0 && measure(`${last.join('')}…`) > maxWidth) last.pop();
  kept[maxLines - 1] = `${last.join('')}…`;
  return kept;
}
