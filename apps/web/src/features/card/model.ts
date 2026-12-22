// 料理足跡與紀錄圖卡的純邏輯（02 L〈料理足跡與紀錄圖卡〉）：挑哪些菜、日期那行字、版面尺寸、照片版型、換行。
// 畫圖在 draw.ts。日期一律是 'YYYY-MM-DD' 字串，直接比較、直接拆，不經過 Date 以免時區位移。
import { inlineText } from '@zhusha/core';

export type Range = 'all' | 'year' | 'recent';
export type Layout = 'grid' | 'timeline';
export type CardSize = 'post' | 'story';

export const RANGES: readonly Range[] = ['all', 'year', 'recent'];
export const MAX_DISHES = 36;
export const MAX_MONTHS = 12;
export const MAX_PER_MONTH = 6;

export const CARD_PIXELS: Record<CardSize, { width: number; height: number }> = {
  post: { width: 1080, height: 1350 },
  story: { width: 1080, height: 1920 },
};

export interface CookLite {
  id: string;
  version_id: string;
  title: string;
  cooked_on: string;
  published_at: string | null;
}

// 足跡上的一道菜（一個版本算一道）
export interface FootprintDish {
  versionId: string;
  // 代表照用哪一次
  cookId: string;
  title: string;
  // 範圍內最早、最晚做的日期
  firstOn: string;
  lastOn: string;
}

const pad = (n: number) => String(n).padStart(2, '0');

const parts = (ymd: string): [number, number, number] => {
  const [y, m, d] = ymd.split('-').map(Number);
  return [y ?? 0, m ?? 1, d ?? 1];
};

// 範圍的第一天（含）；全部是 null。「最近三個月」是三個月前的同一天起（月底往前遇到短月份時停在該月最後一天）
export function rangeStart(range: Range, today: string): string | null {
  if (range === 'all') return null;
  const [y, m, d] = parts(today);
  if (range === 'year') return `${y}-01-01`;
  const month = m - 3 <= 0 ? m + 9 : m - 3;
  const year = m - 3 <= 0 ? y - 1 : y;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${year}-${pad(month)}-${pad(Math.min(d, lastDay))}`;
}

// 同一天做兩次時，後發佈的算比較新
const newerFirst = (a: CookLite, b: CookLite) =>
  b.cooked_on.localeCompare(a.cooked_on) || (b.published_at ?? '').localeCompare(a.published_at ?? '') || b.id.localeCompare(a.id);

// 範圍內做過的每道菜一格：代表照用標星那次（要在範圍內），沒有就用範圍內最新一次；新的在前，最多 36 道
export function footprintDishes(
  cooks: readonly CookLite[],
  starred: ReadonlyMap<string, string>,
  range: Range,
  today: string,
): FootprintDish[] {
  const from = rangeStart(range, today);
  const byVersion = new Map<string, CookLite[]>();
  for (const c of [...cooks].sort(newerFirst)) {
    if (from && c.cooked_on < from) continue;
    const list = byVersion.get(c.version_id);
    if (list) list.push(c);
    else byVersion.set(c.version_id, [c]);
  }
  // Map 照第一次放進去的順序，也就是最近做過的在前
  return [...byVersion].slice(0, MAX_DISHES).map(([versionId, list]) => {
    const latest = list[0]!;
    const cover = list.find((c) => c.id === starred.get(versionId)) ?? latest;
    return { versionId, cookId: cover.id, title: cover.title, firstOn: list[list.length - 1]!.cooked_on, lastOn: latest.cooked_on };
  });
}

export type DateLine =
  | { kind: 'since'; year: number; month: number; day: number }
  | { kind: 'year'; year: number }
  | { kind: 'months'; fromYear: number; fromMonth: number; toYear: number; toMonth: number };

// 標題下面那行日期；不寫幾道、幾次
export function dateLine(range: Range, cooks: readonly CookLite[], today: string): DateLine | null {
  const [y, m] = parts(today);
  if (range === 'year') return { kind: 'year', year: y };
  if (range === 'recent') {
    const [fy, fm] = parts(rangeStart('recent', today)!);
    return { kind: 'months', fromYear: fy, fromMonth: fm, toYear: y, toMonth: m };
  }
  const first = cooks.reduce<string | null>((min, c) => (min === null || c.cooked_on < min ? c.cooked_on : min), null);
  if (first === null) return null;
  const [year, month, day] = parts(first);
  return { kind: 'since', year, month, day };
}

export function gridColumns(count: number): number {
  if (count <= 4) return 2;
  if (count <= 9) return 3;
  if (count <= 16) return 4;
  if (count <= 25) return 5;
  return 6;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const GAP = 12;
export const NAME_HEIGHT = 48;

// 格子版面：正方形照片照欄數排，放不下時整個縮小；9 道以內每格下面留一行菜名。整塊在區域裡置中
export function gridLayout(count: number, area: Rect): { cell: number; nameHeight: number; cells: { x: number; y: number }[] } {
  const cols = gridColumns(count);
  const rows = Math.ceil(count / cols);
  const nameHeight = count <= 9 ? NAME_HEIGHT : 0;
  const cell = Math.floor(
    Math.min((area.width - GAP * (cols - 1)) / cols, (area.height - GAP * (rows - 1)) / Math.max(1, rows) - nameHeight),
  );
  const used = Math.min(cols, count);
  const width = used * cell + (used - 1) * GAP;
  const height = rows * (cell + nameHeight) + (rows - 1) * GAP;
  const left = area.x + Math.round((area.width - width) / 2);
  const top = area.y + Math.max(0, Math.round((area.height - height) / 2));
  const cells = Array.from({ length: count }, (_, i) => ({
    x: left + (i % cols) * (cell + GAP),
    y: top + Math.floor(i / cols) * (cell + nameHeight + GAP),
  }));
  return { cell, nameHeight, cells };
}

export interface MonthRow {
  year: number;
  month: number;
  dishes: FootprintDish[];
}

// 時間版面：依「第一次做的月份」分列，新的月份在上；一列最多 6 道，最多 12 個月
export function timelineRows(dishes: readonly FootprintDish[]): MonthRow[] {
  const byMonth = new Map<string, FootprintDish[]>();
  for (const d of [...dishes].sort((a, b) => b.firstOn.localeCompare(a.firstOn))) {
    const key = d.firstOn.slice(0, 7);
    const list = byMonth.get(key);
    if (list) list.push(d);
    else byMonth.set(key, [d]);
  }
  return [...byMonth].slice(0, MAX_MONTHS).map(([key, list]) => {
    const [year, month] = parts(`${key}-01`);
    return { year, month, dishes: list.slice(0, MAX_PER_MONTH) };
  });
}

export const MONTH_LABEL_WIDTH = 120;

export function timelineLayout(rows: number, area: Rect): { cell: number; left: number; rowY: number[] } {
  const cell = Math.floor(
    Math.min(
      (area.width - MONTH_LABEL_WIDTH - GAP * (MAX_PER_MONTH - 1)) / MAX_PER_MONTH,
      (area.height - GAP * (rows - 1)) / Math.max(1, rows),
    ),
  );
  const width = MONTH_LABEL_WIDTH + MAX_PER_MONTH * cell + (MAX_PER_MONTH - 1) * GAP;
  const height = rows * cell + (rows - 1) * GAP;
  const left = area.x + Math.round((area.width - width) / 2);
  const top = area.y + Math.max(0, Math.round((area.height - height) / 2));
  return { cell, left, rowY: Array.from({ length: rows }, (_, i) => top + i * (cell + GAP)) };
}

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

// 照片區依張數切開，不留空格：1 張滿版；2 張上下平分；3、4 張是上面一張大圖加下面一排
export function photoBoxes(count: number, area: Rect): Rect[] {
  const { x, y, width, height } = area;
  if (count <= 1) return [area];
  if (count === 2) {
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
    { x, y, width, height: height - row - GAP },
    ...Array.from({ length: small }, (_, i) => ({
      x: x + i * (each + GAP),
      y: y + height - row,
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
