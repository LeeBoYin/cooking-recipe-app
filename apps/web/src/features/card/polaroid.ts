// 「拍立得」的位置（17 第七節〈料理足跡與紀錄圖卡的成品〉）：白框相片微微傾斜地散放，純函式。
// 位置與角度只看張數、尺寸和排法，不用亂數，重畫時不會跳。
// 做法：每種張數排成幾排（下面的表），再找放得進照片區、相片的框不蓋到別張照片與菜名的最大尺寸。
import type { CardSize, Rect } from './model.ts';

export const POLAROID_ARRANGEMENTS = 2;

// 白框：左、上、右是相片寬的 6%，下面留白寫菜名
const BORDER = 0.06;
export const POLAROID_NAME_BAND = 64;
// 下面留白裡，菜名的字到這裡為止（更下面的白邊可以被別張蓋到）
const NAME_CLEAR = 52;

export interface Polaroid {
  // 相片（含白框）沒轉之前的位置；轉 angle 度時繞自己的中心
  card: Rect;
  angle: number;
}

/** 相片裡照片（正方形）與菜名那一行的位置，相對 card 沒轉之前 */
export function polaroidParts(card: Rect): { photo: Rect; name: Rect } {
  const border = Math.round(card.width * BORDER);
  const side = card.width - border * 2;
  return {
    photo: { x: card.x + border, y: card.y + border, width: side, height: side },
    name: { x: card.x + border, y: card.y + border + side + 12, width: side, height: 40 },
  };
}

// 不能被蓋到的部分：照片加菜名
function content(card: Rect): Rect {
  const { photo } = polaroidParts(card);
  return { ...photo, height: card.y + card.height - POLAROID_NAME_BAND + NAME_CLEAR - photo.y };
}

/** box 繞 center 轉 angle 度之後的四個角 */
export function corners(box: Rect, angle: number, center = { x: box.x + box.width / 2, y: box.y + box.height / 2 }) {
  const rad = (angle * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return [
    [box.x, box.y],
    [box.x + box.width, box.y],
    [box.x + box.width, box.y + box.height],
    [box.x, box.y + box.height],
  ].map(([x, y]) => ({
    x: center.x + (x! - center.x) * cos - (y! - center.y) * sin,
    y: center.y + (x! - center.x) * sin + (y! - center.y) * cos,
  }));
}

type Point = { x: number; y: number };

// 兩個凸四邊形有沒有重疊（分離軸）
export function overlaps(a: readonly Point[], b: readonly Point[]): boolean {
  return [a, b].every((poly) =>
    poly.every((p, i) => {
      const q = poly[(i + 1) % poly.length]!;
      const axis = { x: q.y - p.y, y: p.x - q.x };
      const span = (points: readonly Point[]) => points.map((v) => v.x * axis.x + v.y * axis.y);
      const [sa, sb] = [span(a), span(b)];
      return Math.max(...sa) > Math.min(...sb) && Math.max(...sb) > Math.min(...sa);
    }),
  );
}

/** card 的內容（照片與菜名）有沒有被 other 的相片蓋到 */
export function covers(other: Polaroid, card: Polaroid): boolean {
  const box = card.card;
  const center = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  return overlaps(corners(other.card, other.angle), corners(content(box), card.angle, center));
}

// 一排的相片：在照片區寬度裡的中心位置（0 靠左、1 靠右），和往下挪多少（相片高的比例，負的往上）
type Slot = { x: number; dy?: number };
// scale：這一排的相片比基本尺寸大多少（張數少的那排放大，排得滿一點）
type Row = Slot[] | { scale: number; slots: Slot[] };
type Pattern = Row[];

const PAIR: Slot[] = [{ x: 0 }, { x: 1 }];
const TRIO: Slot[] = [{ x: 0 }, { x: 0.5 }, { x: 1 }];

// 兩種排法：換擺放的位置與角度
const PATTERNS: Record<CardSize, Record<number, [Pattern, Pattern]>> = {
  post: {
    3: [
      [[{ x: 0.3 }], PAIR],
      [PAIR, [{ x: 0.7 }]],
    ],
    4: [
      [
        [{ x: 0, dy: 0 }, { x: 1, dy: 0.08 }],
        [{ x: 0, dy: -0.08 }, { x: 1, dy: 0 }],
      ],
      [
        [{ x: 0.08, dy: 0.08 }, { x: 0.94 }],
        [{ x: 0.06 }, { x: 0.92, dy: -0.08 }],
      ],
    ],
    5: [
      [{ scale: 1.3, slots: PAIR }, TRIO],
      [TRIO, { scale: 1.3, slots: PAIR }],
    ],
    6: [
      [
        [{ x: 0 }, { x: 0.5, dy: 0.16 }, { x: 1 }],
        [{ x: 0, dy: -0.16 }, { x: 0.5 }, { x: 1, dy: -0.16 }],
      ],
      [
        [{ x: 0, dy: 0.16 }, { x: 0.5 }, { x: 1, dy: 0.16 }],
        [{ x: 0 }, { x: 0.5, dy: -0.16 }, { x: 1 }],
      ],
    ],
  },
  story: {
    3: [
      [{ scale: 1.3, slots: [{ x: 0.3 }] }, PAIR],
      [PAIR, { scale: 1.3, slots: [{ x: 0.7 }] }],
    ],
    4: [
      [
        [{ x: 0, dy: 0 }, { x: 1, dy: 0.12 }],
        [{ x: 0, dy: -0.12 }, { x: 1, dy: 0 }],
      ],
      [
        [{ x: 0.02, dy: 0.18 }, { x: 0.96 }],
        [{ x: 0.04 }, { x: 0.98, dy: -0.18 }],
      ],
    ],
    5: [
      [PAIR, [{ x: 0.5 }], PAIR],
      [[{ x: 0.5 }], [{ x: 0.04 }, { x: 0.82, dy: 0.04 }], [{ x: 0.18, dy: -0.02 }, { x: 0.96 }]],
    ],
    6: [
      // 兩欄三排：每排左右錯開，中間的空隙才不會連成一條直的
      [
        [{ x: 0.02 }, { x: 0.76, dy: 0.08 }],
        [{ x: 0.24, dy: -0.02 }, { x: 0.98, dy: 0.06 }],
        [{ x: 0, dy: -0.06 }, { x: 0.74 }],
      ],
      [
        [{ x: 0.24, dy: 0.08 }, { x: 0.98 }],
        [{ x: 0.02, dy: 0.06 }, { x: 0.76, dy: -0.02 }],
        [{ x: 0.26 }, { x: 1, dy: -0.06 }],
      ],
    ],
  },
};

// 每張傾斜 2–6 度，左右交錯
const ANGLES = [
  [-4, 3, -2.5, 4.5, -3.5, 2.5],
  [3.5, -4.5, 3, -2.5, 4, -3],
];

// 基本寬度是 unit 時的擺法；第一排貼上緣、最後一排貼下緣，中間平均
function place(pattern: Pattern, angles: readonly number[], unit: number, area: Rect): Polaroid[] {
  const rows = pattern.map((row) => (Array.isArray(row) ? { scale: 1, slots: row } : row));
  const count = rows.reduce((sum, row) => sum + row.slots.length, 0);
  const out: Polaroid[] = [];
  rows.forEach(({ scale, slots }, r) => {
    const width = Math.round(unit * scale);
    const height = Math.round(width * (1 - BORDER)) + POLAROID_NAME_BAND;
    for (const slot of slots) {
      const angle = angles[out.length % count]!;
      const rad = Math.abs((angle * Math.PI) / 180);
      // 轉過之後占的寬高
      const spanX = width * Math.cos(rad) + height * Math.sin(rad);
      const spanY = width * Math.sin(rad) + height * Math.cos(rad);
      const cx = area.x + spanX / 2 + (area.width - spanX) * slot.x;
      const top = area.y + spanY / 2;
      const range = area.height - spanY;
      const cy = top + range * (r / Math.max(1, rows.length - 1)) + height * (slot.dy ?? 0);
      out.push({ card: { x: Math.round(cx - width / 2), y: Math.round(Math.min(top + range, Math.max(top, cy)) - height / 2), width, height }, angle });
    }
  });
  return out;
}

function fits(cards: readonly Polaroid[], area: Rect): boolean {
  const inside = cards.every((c) =>
    corners(c.card, c.angle).every(
      (p) => p.x >= area.x - 1 && p.x <= area.x + area.width + 1 && p.y >= area.y - 1 && p.y <= area.y + area.height + 1,
    ),
  );
  // 後放的疊在上面，但兩個方向都查：誰蓋誰都不行
  return inside && cards.every((a, i) => cards.every((b, j) => i === j || !covers(a, b)));
}

const found = new Map<string, Polaroid[]>();

/** 3～6 張拍立得在照片區裡的位置；同樣的張數、尺寸、排法一定得到同樣的結果 */
export function polaroidFrames(count: number, size: CardSize, area: Rect, arrangement = 0): Polaroid[] {
  const n = Math.min(6, Math.max(3, count));
  const which = arrangement % POLAROID_ARRANGEMENTS;
  const key = `${n}:${size}:${which}:${area.x},${area.y},${area.width},${area.height}`;
  let hit = found.get(key);
  if (!hit) {
    const pattern = PATTERNS[size][n]![which]!;
    // 從大往小找第一個放得下的尺寸
    let width = 640;
    do {
      hit = place(pattern, ANGLES[which]!, width, area);
      width -= 4;
    } while (!fits(hit, area) && width > 100);
    found.set(key, hit);
  }
  return hit.slice(0, count);
}
