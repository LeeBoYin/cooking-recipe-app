// 「拍立得」的位置（17 第七節〈料理足跡與紀錄圖卡的成品〉）：白框相片微微傾斜地散放，純函式。
// 位置與角度只看張數、尺寸和排法，不用亂數，重畫時不會跳。
// 每一種組合的擺法寫成下面的表：相片的框可以稍微重疊，但不蓋到別張的照片與菜名（collage.test.ts 檢查）。
import type { CardSize, Rect } from './model.ts';

export const POLAROID_ARRANGEMENTS = 2;

// 白框：左、上、右是相片寬的 6%，下面留白寫菜名
const BORDER = 0.06;
export const POLAROID_NAME_BAND = 64;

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

// 每張相片：[寬, 橫向位置, 直向位置]。位置是轉過之後的框在照片區裡能移動的範圍的比例：0 靠左（上）、1 靠右（下）。
// 順序就是照片的順序（大致由上到下），傾斜的角度照這個順序取。
type Card = readonly [width: number, x: number, y: number];

const LAYOUT_TABLE: Record<CardSize, Record<number, readonly [readonly Card[], readonly Card[]]>> = {
  post: {
    3: [
      [[420, 0.3, 0], [420, 0.001, 0.999], [420, 1, 1]],
      [[420, 0.001, 0], [420, 1, 0.001], [420, 0.701, 0.999]],
    ],
    4: [
      [[428, 0.002, 0], [428, 0.999, 0.001], [428, 0.001, 0.999], [428, 0.926, 1]],
      [[471, 0, 0], [369, 1, 0.013], [369, 0.002, 1], [471, 1, 1]],
    ],
    5: [
      [[400, 0.001, 0], [400, 1, 0.001], [308, 0, 0.998], [308, 0.499, 0.766], [308, 1, 1]],
      [[308, 0, 0], [308, 0.5, 0.208], [308, 1, 0.001], [400, 0.017, 1], [400, 0.983, 0.969]],
    ],
    6: [
      [[314, 0, 0], [314, 0.505, 0.233], [314, 1, 0], [314, 0, 0.807], [314, 0.511, 1], [314, 1, 0.726]],
      [[368, 0, 0], [278, 0.588, 0], [278, 1, 0.309], [278, 0, 0.766], [278, 0.421, 1], [368, 1, 1]],
    ],
  },
  story: {
    3: [
      [[603, 0.299, 0], [464, 0.001, 1], [464, 0.999, 1]],
      [[456, 0.001, 0], [456, 0.999, 0], [593, 0.7, 1]],
    ],
    4: [
      [[464, 0, 0], [464, 1, 0.214], [464, 0, 0.836], [464, 1, 1]],
      [[519, 0, 0.015], [396, 1, 0.033], [396, 0, 0.987], [519, 1, 1]],
    ],
    5: [
      [[445, 0, 0.001], [356, 1, 0], [356, 0.81, 0.508], [445, 0, 0.978], [356, 1, 1]],
      [[356, 0.634, 0], [356, 0, 0.296], [356, 1, 0.512], [356, 0.003, 0.999], [356, 0.713, 1]],
    ],
    6: [
      [[356, 0, 0], [356, 0.946, 0.001], [356, 0.244, 0.493], [356, 1, 0.509], [356, 0.019, 1], [356, 0.806, 1]],
      [[413, 0.051, 0], [328, 0.839, 0], [328, 0.022, 0.549], [328, 0.864, 0.455], [328, 0.008, 1], [413, 0.994, 1]],
    ],
  },
};

// 每張傾斜 2–6 度，左右交錯
const ANGLES = [
  [-4, 3, -2.5, 4.5, -3.5, 2.5],
  [3.5, -4.5, 3, -2.5, 4, -3],
];

/** 3～6 張拍立得在照片區裡的位置 */
export function polaroidFrames(count: number, size: CardSize, area: Rect, arrangement = 0): Polaroid[] {
  const which = arrangement % POLAROID_ARRANGEMENTS;
  const cards = LAYOUT_TABLE[size][Math.min(6, Math.max(3, count))]![which]!;
  return cards.slice(0, count).map(([width, fx, fy], i) => {
    const height = Math.round(width * (1 - BORDER)) + POLAROID_NAME_BAND;
    const angle = ANGLES[which]![i]!;
    const rad = Math.abs((angle * Math.PI) / 180);
    // 轉過之後占的寬高
    const spanX = width * Math.cos(rad) + height * Math.sin(rad);
    const spanY = width * Math.sin(rad) + height * Math.cos(rad);
    const cx = area.x + spanX / 2 + (area.width - spanX) * fx;
    const cy = area.y + spanY / 2 + (area.height - spanY) * fy;
    return { card: { x: Math.round(cx - width / 2), y: Math.round(cy - height / 2), width, height }, angle };
  });
}
