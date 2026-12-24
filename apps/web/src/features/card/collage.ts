// 料理足跡（拼一張）的純邏輯（02 L〈料理足跡與紀錄圖卡〉、17 第七節〈料理足跡與紀錄圖卡的成品〉）：
// 範圍、挑照片、「日子」分列、換照片，以及成品上每張照片的位置。畫圖在 draw.ts。
// 日期一律是 'YYYY-MM-DD' 字串，直接比較、直接拆；要算星期時才用 UTC 的 Date，免得時區位移。
import { CARD_PIXELS, GAP, type CardSize, type Rect } from './model.ts';
import { POLAROID_ARRANGEMENTS } from './polaroid.ts';

export type Range = 'all' | 'year' | 'month' | 'week';
export type Layout = 'mosaic' | 'full' | 'polaroid' | 'days' | 'grid';
// 「日子」的一列是多久
export type Unit = 'day' | 'week' | 'month';

export const RANGES: readonly Range[] = ['all', 'year', 'month', 'week'];
export const LAYOUTS: readonly Layout[] = ['mosaic', 'full', 'polaroid', 'days', 'grid'];
// 版型的張數：至少、建議、上限
export const MIN_PHOTOS: Record<Layout, number> = { mosaic: 2, full: 1, polaroid: 3, days: 2, grid: 4 };
export const SUGGESTED_PHOTOS: Record<Layout, number> = { mosaic: 6, full: 3, polaroid: 5, days: 18, grid: 4 };
export const MAX_PHOTOS: Record<Layout, number> = { mosaic: 9, full: 4, polaroid: 6, days: 18, grid: 36 };
export const MAX_DAY_ROWS = 6;
export const MAX_PER_ROW = 4;
export const TITLE_MAX = 12;

export interface CookLite {
  id: string;
  version_id: string;
  title: string;
  cooked_on: string;
  published_at: string | null;
}

export interface PhotoRow {
  id: string;
  owner_id: string;
  sort_order: number;
  thumb_path: string;
  feed_path: string;
  storage_path: string;
  width: number;
  height: number;
}

export interface CollagePhoto {
  id: string;
  cookId: string;
  versionId: string;
  title: string;
  cookedOn: string;
  // 400、1080、1600px 三種檔案
  thumb: string;
  feed: string;
  full: string;
  width: number;
  height: number;
}

const parts = (ymd: string): [number, number, number] => {
  const [y, m, d] = ymd.split('-').map(Number);
  return [y ?? 0, m ?? 1, d ?? 1];
};
const utc = (ymd: string): number => {
  const [y, m, d] = parts(ymd);
  return Date.UTC(y, m - 1, d);
};
const fromUtc = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
const DAY_MS = 86_400_000;

// ── 照片與範圍 ──

// 同一天做兩次時，後發佈的算比較新
const newerFirst = (a: CookLite, b: CookLite) =>
  b.cooked_on.localeCompare(a.cooked_on) || (b.published_at ?? '').localeCompare(a.published_at ?? '') || b.id.localeCompare(a.id);

/** 全部的照片：做的日期新的在前，同一次裡照原本的順序 */
export function collagePhotos(cooks: readonly CookLite[], rows: readonly PhotoRow[]): CollagePhoto[] {
  const byCook = new Map<string, PhotoRow[]>();
  for (const row of rows) {
    const list = byCook.get(row.owner_id);
    if (list) list.push(row);
    else byCook.set(row.owner_id, [row]);
  }
  return [...cooks].sort(newerFirst).flatMap((cook) =>
    (byCook.get(cook.id) ?? [])
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((p) => ({
        id: p.id,
        cookId: cook.id,
        versionId: cook.version_id,
        title: cook.title,
        cookedOn: cook.cooked_on,
        thumb: p.thumb_path,
        feed: p.feed_path,
        full: p.storage_path,
        width: p.width,
        height: p.height,
      })),
  );
}

/** 範圍的第一天（含）；全部是 null。「最近一個月」是上個月的同一天起（遇到短月份停在月底），「最近一週」連今天共 7 天 */
export function rangeStart(range: Range, today: string): string | null {
  if (range === 'all') return null;
  const [y, m, d] = parts(today);
  if (range === 'year') return `${y}-01-01`;
  if (range === 'week') return fromUtc(utc(today) - 6 * DAY_MS);
  const year = m === 1 ? y - 1 : y;
  const month = m === 1 ? 12 : m - 1;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return fromUtc(Date.UTC(year, month - 1, Math.min(d, lastDay)));
}

export function inRange<T extends { cookedOn: string }>(items: readonly T[], range: Range, today: string): T[] {
  const from = rangeStart(range, today);
  return from === null ? [...items] : items.filter((p) => p.cookedOn >= from);
}

/** 「選照片」面板上列哪些範圍：沒有紀錄的、和更大的範圍一樣的不列；只剩「全部」時整排不出現（回空陣列） */
export function availableRanges(cooks: readonly { cooked_on: string }[], today: string): Range[] {
  const seen = new Set<number>();
  const out = RANGES.filter((range) => {
    const from = rangeStart(range, today);
    const count = cooks.filter((c) => from === null || c.cooked_on >= from).length;
    // 每個範圍都是「某天以後的全部」，筆數一樣就是同一批紀錄
    if (count === 0 || seen.has(count)) return false;
    seen.add(count);
    return true;
  });
  return out.length > 1 ? out : [];
}

export type DateLine =
  | { kind: 'since'; year: number; month: number; day: number }
  | { kind: 'year'; year: number }
  | { kind: 'span'; from: { year: number; month: number; day: number }; to: { year: number; month: number; day: number } };

const ymdOf = (ymd: string) => {
  const [year, month, day] = parts(ymd);
  return { year, month, day };
};

/** 標題下面那行日期；不寫幾道、幾次 */
export function dateLine(range: Range, cooks: readonly { cooked_on: string }[], today: string): DateLine | null {
  if (range === 'year') return { kind: 'year', year: parts(today)[0] };
  if (range === 'month' || range === 'week') return { kind: 'span', from: ymdOf(rangeStart(range, today)!), to: ymdOf(today) };
  const first = cooks.reduce<string | null>((min, c) => (min === null || c.cooked_on < min ? c.cooked_on : min), null);
  return first === null ? null : { kind: 'since', ...ymdOf(first) };
}

// ── 「日子」的分列 ──

/** 那一列的代號：某一天、某一週的星期一、某個月（YYYY-MM） */
export function periodOf(ymd: string, unit: Unit): string {
  if (unit === 'day') return ymd;
  if (unit === 'month') return ymd.slice(0, 7);
  const ms = utc(ymd);
  return fromUtc(ms - ((new Date(ms).getUTCDay() + 6) % 7) * DAY_MS);
}

/** 有做菜的日子不超過 6 天：一天一列；超過、但不超過兩個月份：一週一列；再多：一個月一列 */
export function unitFor(dates: readonly string[]): Unit {
  if (new Set(dates).size <= MAX_DAY_ROWS) return 'day';
  return new Set(dates.map((d) => d.slice(0, 7))).size <= 2 ? 'week' : 'month';
}

export interface DayRow {
  key: string;
  // 這一列的第一天與最後一天（一天一列時是同一天）
  from: string;
  to: string;
  photos: CollagePhoto[];
}

function dayRow(key: string, unit: Unit, photos: CollagePhoto[]): DayRow {
  const from = unit === 'month' ? `${key}-01` : key;
  const [y, m] = parts(from);
  const to = unit === 'day' ? from : unit === 'week' ? fromUtc(utc(from) + 6 * DAY_MS) : fromUtc(Date.UTC(y, m, 0));
  return { key, from, to, photos };
}

function group<T>(items: readonly T[], key: (item: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const item of items) {
    const k = key(item);
    const list = out.get(k);
    if (list) list.push(item);
    else out.set(k, [item]);
  }
  return out;
}

// 新的在上，最多 6 列
const latestRows = <T>(groups: Map<string, T>): [string, T][] =>
  [...groups].sort((a, b) => b[0].localeCompare(a[0])).slice(0, MAX_DAY_ROWS);

// 一列裡自動放照片的先後：先放不同的菜，再放同一道菜的另一次，最後是同一次的其他照片（各次輪流）
function rowQueue(photos: readonly CollagePhoto[]): CollagePhoto[] {
  const cooks = [...group(photos, (p) => p.cookId).values()];
  const versions = new Set<string>();
  const first: CollagePhoto[] = [];
  const again: CollagePhoto[] = [];
  for (const [cover] of cooks) {
    (versions.has(cover!.versionId) ? again : first).push(cover!);
    versions.add(cover!.versionId);
  }
  return [...first, ...again, ...roundRobin(cooks.map((list) => list.slice(1)))];
}

// 每一串輪流拿一個，拿到沒有為止
function roundRobin<T>(lists: readonly (readonly T[])[]): T[] {
  const out: T[] = [];
  const longest = Math.max(0, ...lists.map((l) => l.length));
  for (let i = 0; i < longest; i += 1) {
    for (const list of lists) if (i < list.length) out.push(list[i]!);
  }
  return out;
}

function autoDayRows(photos: readonly CollagePhoto[], unit: Unit): DayRow[] {
  const rows = latestRows(group(photos, (p) => periodOf(p.cookedOn, unit))).map(([key, list]) => ({ key, queue: rowQueue(list) }));
  const taken = rows.map(() => 0);
  let total = 0;
  for (let round = 0; round < MAX_PER_ROW; round += 1) {
    rows.forEach((row, i) => {
      if (total < MAX_PHOTOS.days && round < row.queue.length) {
        taken[i]! += 1;
        total += 1;
      }
    });
  }
  return rows.map((row, i) => dayRow(row.key, unit, row.queue.slice(0, taken[i])));
}

// 自己挑的照日期分列，列裡照挑的順序
function pickedDayRows(picked: readonly CollagePhoto[], unit: Unit): DayRow[] {
  return latestRows(group(picked, (p) => periodOf(p.cookedOn, unit))).map(([key, list]) => dayRow(key, unit, list.slice(0, MAX_PER_ROW)));
}

// ── 挑照片 ──

/** 大小拼、滿版、拍立得、格子的自動挑：每道菜的代表照在前（新做的菜在前），不夠再用這些菜的其他照片輪流補 */
export function autoPick(layout: Exclude<Layout, 'days'>, photos: readonly CollagePhoto[], starred: ReadonlyMap<string, string>): CollagePhoto[] {
  const covers: CollagePhoto[] = [];
  const others: CollagePhoto[][] = [];
  for (const [versionId, list] of group(photos, (p) => p.versionId)) {
    // 代表照用標星那次（要在範圍內），沒有就用範圍內最新一次
    const cover = list.find((p) => p.cookId === starred.get(versionId)) ?? list[0]!;
    covers.push(cover);
    others.push(list.filter((p) => p !== cover));
  }
  const suggested = SUGGESTED_PHOTOS[layout];
  // 菜比建議張數多時：格子放到上限，其他只放建議的張數
  if (covers.length >= suggested) return covers.slice(0, layout === 'grid' ? MAX_PHOTOS.grid : suggested);
  return [...covers, ...roundRobin(others)].slice(0, suggested);
}

export interface Manual {
  ids: string[];
  // 「日子」裡換過、拿掉過時，列的長度照換之前的，免得換一張整個版面就重排
  unit?: Unit;
}

export interface Composition {
  // 實際用的版型：選的版型放不了時是滿版
  layout: Layout;
  // 版型選項裡有哪些
  available: Layout[];
  // 圖上的照片，照圖上的順序
  placed: CollagePhoto[];
  rows: DayRow[] | null;
  unit: Unit | null;
}

/** photos 是範圍裡的照片（新的在前）；manual 是 null 表示自動挑 */
export function compose(
  layout: Layout,
  photos: readonly CollagePhoto[],
  manual: Manual | null,
  starred: ReadonlyMap<string, string>,
): Composition {
  const byId = new Map(photos.map((p) => [p.id, p]));
  const picked = manual?.ids.flatMap((id) => byId.get(id) ?? []) ?? [];
  const isManual = picked.length > 0;
  // 版型放不放得了看範圍裡有幾張，和挑了幾張無關
  const effective = photos.length >= MIN_PHOTOS[layout] ? layout : 'full';
  const available = LAYOUTS.filter((l) => photos.length >= MIN_PHOTOS[l]);
  const chosen = isManual ? topUp(effective, picked, photos, starred) : picked;
  if (effective === 'days') {
    const unit = (isManual ? manual!.unit : undefined) ?? unitFor((isManual ? chosen : photos).map((p) => p.cookedOn));
    const rows = isManual ? pickedDayRows(chosen, unit) : autoDayRows(photos, unit);
    return { layout: effective, available, placed: rows.flatMap((r) => r.photos), rows, unit };
  }
  const placed = isManual ? chosen.slice(0, MAX_PHOTOS[effective]) : autoPick(effective, photos, starred);
  return { layout: effective, available, placed, rows: null, unit: null };
}

// 自己挑的不夠這個版型「至少」的張數（換版型時）：照自動挑的順序補到至少那麼多，自己挑的排前面；manual 本身不動
function topUp(layout: Layout, picked: CollagePhoto[], photos: readonly CollagePhoto[], starred: ReadonlyMap<string, string>): CollagePhoto[] {
  const short = MIN_PHOTOS[layout] - picked.length;
  if (short <= 0) return picked;
  const auto =
    layout === 'days'
      ? autoDayRows(photos, unitFor(photos.map((p) => p.cookedOn))).flatMap((r) => r.photos)
      : autoPick(layout, photos, starred);
  const have = new Set(picked);
  return [...picked, ...auto.filter((p) => !have.has(p)).slice(0, short)];
}

/** 在目前版型拿掉照片、或在面板挑完之後的版型：挑的不到「至少」就改用滿版（這時不自動補回來） */
export const layoutAfterEdit = (layout: Layout, count: number): Layout => (count < MIN_PHOTOS[layout] ? 'full' : layout);

/** 換照片、拿掉照片時改的清單：自己挑的（含放不下、沒顯示的），加上圖上為了補到「至少」而放的 */
export function editableIds(manual: Manual | null, placed: readonly CollagePhoto[]): string[] {
  const picked = manual?.ids ?? [];
  const have = new Set(picked);
  return [...picked, ...placed.map((p) => p.id).filter((id) => !have.has(id))];
}

/** 把圖上的 current 換成 next；next 已經在清單裡就兩張互換位置 */
export function swapPhoto(ids: readonly string[], current: string, next: string): string[] {
  const at = ids.indexOf(current);
  const other = ids.indexOf(next);
  const out = [...ids];
  if (at < 0 || current === next) return out;
  out[at] = next;
  if (other >= 0) out[other] = current;
  return out;
}

/** 「換照片」面板列的照片：目前這張、同一道菜的其他照片、範圍內其他菜的。
 * 「日子」只能換成同一列那段時間、而且還沒在圖上的照片 */
export function swapChoices(current: CollagePhoto, photos: readonly CollagePhoto[], composition: Composition): CollagePhoto[] {
  const { unit, placed } = composition;
  const shown = new Set(placed.map((p) => p.id));
  const pool = photos.filter(
    (p) =>
      p.id !== current.id &&
      (unit === null || (!shown.has(p.id) && periodOf(p.cookedOn, unit) === periodOf(current.cookedOn, unit))),
  );
  return [current, ...pool.filter((p) => p.versionId === current.versionId), ...pool.filter((p) => p.versionId !== current.versionId)];
}

// ── 成品上的位置 ──

export const CARD_MARGIN = 64;
// 限時動態上下各多留給 IG 的介面
export const STORY_SAFE = 160;
export const FOOTER_HEIGHT = 48;
const FOOTER_GAP = 32;
// 標題 72、底線、日期 44 與下面的間距加起來
const HEADER_HEIGHT = 192;
export const NAME_HEIGHT = 48;
export const DAY_LABEL_WIDTH = 160;
export const FULL_GAP = 4;
// 滿版下面黑底的高度
export const FULL_BAR: Record<CardSize, number> = { post: 200, story: 340 };
// 「日子」一列一張時，右邊至少有這麼寬才寫菜名
const MIN_NAME_SLOT = 100;

export function cardInner(size: CardSize): Rect {
  const { width, height } = CARD_PIXELS[size];
  const top = CARD_MARGIN + (size === 'story' ? STORY_SAFE : 0);
  return { x: CARD_MARGIN, y: top, width: width - CARD_MARGIN * 2, height: height - top * 2 };
}

/** 放照片的區域：滿版貼齊上、左、右三邊，其他版型在標題與字標中間 */
export function photoArea(layout: Layout, size: CardSize): Rect {
  const { width, height } = CARD_PIXELS[size];
  if (layout === 'full') return { x: 0, y: 0, width, height: height - FULL_BAR[size] };
  const inner = cardInner(size);
  return { x: inner.x, y: inner.y + HEADER_HEIGHT, width: inner.width, height: inner.height - HEADER_HEIGHT - FOOTER_HEIGHT - FOOTER_GAP };
}

// 把長度切成幾段（中間留 gap），照比例分，除不盡的零頭給最後一段
function split(total: number, weights: readonly number[], gap: number): { at: number; size: number }[] {
  const free = total - gap * (weights.length - 1);
  const sum = weights.reduce((a, b) => a + b, 0);
  let at = 0;
  let used = 0;
  return weights.map((w, i) => {
    const size = i === weights.length - 1 ? free - used : Math.floor((free * w) / sum);
    const out = { at, size };
    used += size;
    at += size + gap;
    return out;
  });
}

// 大小拼的排法：一塊切成幾塊，照「上到下、左到右」放照片，第一塊（主角）最大
type Node = null | { dir: 'row' | 'col'; parts: [number, Node][] };
const row = (...list: [number, Node][]): Node => ({ dir: 'row', parts: list });
const col = (...list: [number, Node][]): Node => ({ dir: 'col', parts: list });
const _ = null;
const even = (dir: 'row' | 'col', n: number): Node => ({ dir, parts: Array.from({ length: n }, (): [number, Node] => [1, _]) });
const [r2, r3, r4] = [even('row', 2), even('row', 3), even('row', 4)];
const [c2, c3, c4] = [even('col', 2), even('col', 3), even('col', 4)];

// 每種張數都有主角偏橫（col 開頭）與偏直（row 開頭）的排法
export const MOSAICS: Record<number, Node[]> = {
  2: [col([3, _], [2, _]), row([3, _], [2, _])],
  3: [col([3, _], [2, r2]), row([3, _], [2, c2])],
  4: [col([62, _], [38, r3]), row([62, _], [38, c3]), col([58, row([64, _], [36, _])], [42, row([45, _], [55, _])])],
  5: [
    col([50, _], [50, col([1, r2], [1, r2])]),
    row([55, _], [45, c4]),
    col([62, row([62, _], [38, c2])], [38, r2]),
    row([64, col([65, _], [35, r2])], [36, c2]),
  ],
  6: [col([66, row([66, _], [34, c2])], [34, r3]), col([46, _], [27, r2], [27, r3]), row([62, col([62, _], [38, r2])], [38, c3])],
  7: [col([60, row([66, _], [34, c2])], [40, r4]), col([44, _], [28, r3], [28, r3]), row([64, col([60, _], [40, r2])], [36, c4])],
  8: [
    col([62, row([66, _], [34, c3])], [38, r4]),
    col([40, _], [30, r3], [30, r4]),
    row([64, col([58, _], [21, r2], [21, r2])], [36, c3]),
  ],
  9: [
    col([55, row([66, _], [34, c2])], [22, r3], [23, r3]),
    col([36, _], [32, r4], [32, r4]),
    row([64, col([60, _], [20, r2], [20, r2])], [36, c4]),
  ],
};

export function mosaicFrames(node: Node, area: Rect): Rect[] {
  if (node === null) return [area];
  const across = node.dir === 'row';
  const cuts = split(across ? area.width : area.height, node.parts.map((p) => p[0]), GAP);
  return node.parts.flatMap(([, child], i) => {
    const { at, size } = cuts[i]!;
    return mosaicFrames(
      child,
      across ? { x: area.x + at, y: area.y, width: size, height: area.height } : { x: area.x, y: area.y + at, width: area.width, height: size },
    );
  });
}

// 這張照片放進框裡會被裁掉多少（0 是完全不裁）
function cropped(photo: { width: number; height: number }, box: Rect): number {
  const a = photo.width / photo.height;
  const b = box.width / box.height;
  return 1 - Math.min(a / b, b / a);
}

/** 排法照整體裁掉多少排（裁掉的面積加起來，不改照片順序）：第一種是裁掉最少的，換排法時依序往下換 */
export function mosaicBoxes(photos: readonly { width: number; height: number }[], area: Rect, arrangement = 0): Rect[] {
  if (photos.length <= 1) return [area];
  const ranked = MOSAICS[Math.min(photos.length, MAX_PHOTOS.mosaic)]!.map((node) => {
    const boxes = mosaicFrames(node, area);
    const loss = boxes.reduce((sum, box, i) => sum + box.width * box.height * cropped(photos[i]!, box), 0);
    return { boxes, loss: Math.round(loss) };
  });
  ranked.sort((a, b) => a.loss - b.loss);
  return ranked[arrangement % ranked.length]!.boxes;
}

/** 滿版：1 張整塊；2 張上下平分；3、4 張是上面一大、下面一排。
 * 另一種排法：2 張左右平分；3、4 張大圖在下面。第一個框一律放第一張（大圖） */
export function fullBoxes(count: number, area: Rect, arrangement = 0): Rect[] {
  if (count <= 1) return [area];
  const other = arrangement % 2 === 1;
  if (count === 2) {
    return split(other ? area.width : area.height, [1, 1], FULL_GAP).map((c) =>
      other ? { ...area, x: area.x + c.at, width: c.size } : { ...area, y: area.y + c.at, height: c.size },
    );
  }
  const rows = split(area.height, other ? [1, 2] : [2, 1], FULL_GAP);
  const [big, small] = other ? [rows[1]!, rows[0]!] : [rows[0]!, rows[1]!];
  const cells = split(area.width, Array.from({ length: count - 1 }, () => 1), FULL_GAP);
  return [
    { x: area.x, y: area.y + big.at, width: area.width, height: big.size },
    ...cells.map((c) => ({ x: area.x + c.at, y: area.y + small.at, width: c.size, height: small.size })),
  ];
}

// 換欄數時，每一格的長邊最多是短邊的兩倍；最多三種排法
const GRID_MAX_STRETCH = 2;
const GRID_ARRANGEMENTS = 3;

/** 格子的排法：每排幾張。第一個是最接近正方形的；其他的是換欄數，太扁、太瘦的不算。
 * 排數看最不方的那一格：寬高比和 1 差最少的排法。這樣量，扁格子比瘦高格子扣得重；4～36 張裡，
 * 排得出全部落在 4:5～5:4 的排法時一定挑到它，排不出來就超出。 */
export function gridRows(count: number, area: Rect): number[][] {
  const nameHeight = count <= 9 ? NAME_HEIGHT : 0;
  const all: { counts: number[]; off: number; stretch: number }[] = [];
  for (let rows = 1; rows <= count; rows += 1) {
    const base = Math.floor(count / rows);
    const counts = Array.from({ length: rows }, (_, i) => (i < rows - (count % rows) ? base : base + 1));
    const height = (area.height - GAP * (rows - 1)) / rows - nameHeight;
    if (height <= 0) break;
    const ratios = counts.map((n) => (area.width - GAP * (n - 1)) / n / height);
    all.push({
      counts,
      off: Math.max(...ratios.map((r) => Math.abs(r - 1))),
      stretch: Math.max(...ratios.map((r) => Math.max(r, 1 / r))),
    });
  }
  all.sort((a, b) => a.off - b.off);
  const [best, ...rest] = all;
  return [best!, ...rest.filter((r) => r.stretch <= GRID_MAX_STRETCH)].slice(0, GRID_ARRANGEMENTS).map((r) => r.counts);
}

/** 格子：一定排滿照片區。每排高度相同、各自平分寬度，各排張數最多差 1，少的排在上面（新的照片大一點）。
 * names：9 張以內每格下面放菜名的位置 */
export function gridBoxes(count: number, area: Rect, arrangement = 0): { boxes: Rect[]; names: Rect[] | null } {
  const nameHeight = count <= 9 ? NAME_HEIGHT : 0;
  const options = gridRows(count, area);
  const counts = options[arrangement % options.length]!;
  const boxes: Rect[] = [];
  const names: Rect[] = [];
  const rows = split(area.height, counts.map(() => 1), GAP);
  counts.forEach((inRow, i) => {
    const { at, size } = rows[i]!;
    const y = area.y + at;
    const height = size - nameHeight;
    for (const c of split(area.width, Array.from({ length: inRow }, () => 1), GAP)) {
      boxes.push({ x: area.x + c.at, y, width: c.size, height });
      names.push({ x: area.x + c.at, y: y + height + 8, width: c.size, height: NAME_HEIGHT - 8 });
    }
  });
  return { boxes, names: nameHeight > 0 ? names : null };
}

/** 這個版型在這個張數、尺寸下有幾種排法（02 L〈換排法〉）。1 表示再點沒有動作 */
export function arrangementCount(layout: Layout, count: number, size: CardSize): number {
  if (count <= 1 || layout === 'days') return 1;
  if (layout === 'mosaic') return MOSAICS[Math.min(count, MAX_PHOTOS.mosaic)]!.length;
  if (layout === 'grid') return gridRows(count, photoArea('grid', size)).length;
  if (layout === 'polaroid') return POLAROID_ARRANGEMENTS;
  return 2;
}

export interface DayRowFrame {
  // 左邊寫日期的那一塊
  label: Rect;
  boxes: Rect[];
  // 一列只有一張、放不滿時，右邊寫菜名的地方
  name: Rect | null;
}

/** 「日子」：每列高度相同；右邊的照片平分剩下的寬度、排滿。只有一張的列最寬是高的 2 倍，放不滿時靠左 */
export function dayFrames(counts: readonly number[], area: Rect): DayRowFrame[] {
  const region = area.width - DAY_LABEL_WIDTH;
  const x = area.x + DAY_LABEL_WIDTH;
  return split(area.height, counts.map(() => 1), GAP).map(({ at, size: height }, i) => {
    const y = area.y + at;
    const count = counts[i]!;
    const cuts = split(region, Array.from({ length: count }, () => 1), GAP);
    const most = height * 2;
    const capped = count === 1 && cuts[0]!.size > most;
    const boxes = cuts.map((c) => ({ x: x + c.at, y, width: capped ? most : c.size, height }));
    const after = boxes[boxes.length - 1]!.x + boxes[boxes.length - 1]!.width + GAP + 4;
    const room = area.x + area.width - after;
    return {
      label: { x: area.x, y, width: DAY_LABEL_WIDTH - GAP, height },
      boxes,
      name: count === 1 && room >= MIN_NAME_SLOT ? { x: after, y, width: room, height } : null,
    };
  });
}

/** 這一格要用哪一個檔案：格子小用 400px；滿版的大圖放得比 1080px 大時用最大的那一份 */
export function fileFor(photo: CollagePhoto, box: Rect, layout: Layout): string {
  const scale = Math.max(box.width / photo.width, box.height / photo.height);
  const longEdge = scale * Math.max(photo.width, photo.height);
  if (longEdge <= 440) return photo.thumb;
  return layout === 'full' && longEdge > 1080 ? photo.full : photo.feed;
}
