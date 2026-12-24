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

// 版型只決定照片怎麼排：一張、大圖在上、大圖在下
export type CookLayout = 'single' | 'top' | 'bottom';

/** 圖上放哪幾張（02 L〈紀錄圖卡放哪些照片〉）。picked 是自己挑的照片 ID（依順序），null 是照自動的規則。
 * 「一張」只放第一張；其他版型沒挑過照順序放最多 4 張，挑的不到 2 張時照順序補到 2 張 */
export function cardPhotos<T extends { id: string }>(layout: CookLayout, all: readonly T[], picked: readonly string[] | null): T[] {
  const chosen = picked?.flatMap((id) => all.filter((p) => p.id === id)) ?? [];
  if (chosen.length === 0) return all.slice(0, layout === 'single' ? 1 : MAX_CARD_PHOTOS);
  if (layout === 'single') return chosen.slice(0, 1);
  const rest = all.filter((p) => !chosen.includes(p));
  return [...chosen, ...rest.slice(0, Math.max(0, 2 - chosen.length))].slice(0, MAX_CARD_PHOTOS);
}

/** 在面板挑完、或拿掉照片之後的版型：剩一張用「一張」；「一張」挑了兩張以上改用大圖在上 */
export function layoutForCount(layout: CookLayout, count: number): CookLayout {
  if (count < 2) return 'single';
  return layout === 'single' ? 'top' : layout;
}

/** 心得最多幾行。available：照片加文字能用的高度；fixed：照片以外、心得以外的高度（間距、菜名、副標題、日期） */
export function cookBodyMax({ size, available, fixed, photos }: { size: CardSize; available: number; fixed: number; photos: number }): number {
  if (size === 'post') return POST_BODY_LINES;
  return Math.floor((available - (photos > 1 ? MIN_AREA_MANY : MIN_AREA_ONE) - fixed) / CARD_BODY_LINE);
}

// 照片區依版型切開，不留空格：一張放滿；大圖在上是上面一張大圖加下面一排，大圖在下反過來；
// 只有兩張時分別是上下平分、左右平分。第一個框一律放第一張（大圖）
export function photoBoxes(count: number, area: Rect, layout: CookLayout): Rect[] {
  const { x, y, width, height } = area;
  if (count <= 1 || layout === 'single') return [area];
  const bottom = layout === 'bottom';
  if (count === 2) {
    if (bottom) {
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
    { x, y: bottom ? y + row + GAP : y, width, height: height - row - GAP },
    ...Array.from({ length: small }, (_, i) => ({
      x: x + i * (each + GAP),
      y: bottom ? y : y + height - row,
      // 除不盡的零頭給最右邊那張
      width: i === small - 1 ? width - i * (each + GAP) : each,
      height: row,
    })),
  ];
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
