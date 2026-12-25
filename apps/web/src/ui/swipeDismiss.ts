// 滑動關閉的計算（純函式，不碰 DOM）：往下滑關閉全螢幕畫面、往上滑關閉提示。

export const CLOSE_VELOCITY = 0.5; // px/ms，和底部面板同一個值
export const SLOP = 10; // 手指移動超過這個距離才判斷方向
export const CLOSE_DISTANCE = 100;
const MIN_FLING = 24; // 甩一下也要至少移動這麼多
const PUSH_BACK = 0.05; // 往上的速度超過這個（px/ms）算是往回推；小於它當作手指抖動
const UP_MAX = 24; // 往上最多被拉起幾 px
const FOLLOW_X = 0.3; // 左右跟著手指的比例
const MIN_SCALE = 0.85;
const SHRINK_AT = 400; // 往下幾 px 縮到最小的比例尺
const CLEAR_AT = 300; // 往下幾 px 背景完全透明

export type Direction = 'wait' | 'down' | 'up' | 'ignore';
export type Sample = { t: number; y: number };
export type DragStyle = { x: number; y: number; scale: number; fade: number };

export function classifySwipe(dx: number, dy: number): Direction {
  if (Math.hypot(dx, dy) < SLOP) return 'wait';
  if (Math.abs(dy) <= Math.abs(dx)) return 'ignore';
  return dy > 0 ? 'down' : 'up';
}

// 拉得越多越吃力，漸近 UP_MAX
const damp = (pull: number) => UP_MAX * (1 - Math.exp(-pull / (UP_MAX * 1.6)));

// dx、dy：手指從起點移動的距離。往下起手的 1:1 跟著走；往上起手的只能被拉起一點點
export function dragStyle(direction: 'down' | 'up', dx: number, dy: number): DragStyle {
  const up = dy < 0 ? -damp(-dy) : 0;
  const y = direction === 'down' && dy >= 0 ? dy : up;
  const down = Math.max(0, y);
  return {
    x: direction === 'down' ? dx * FOLLOW_X : 0,
    y,
    scale: Math.max(MIN_SCALE, 1 - (down / SHRINK_AT) * (1 - MIN_SCALE) * 2),
    fade: Math.max(0, 1 - down / CLEAR_AT),
  };
}

// 放開時要不要關。samples 是最後幾個取樣點（含放開那一刻）
export function shouldDismiss(dy: number, samples: Sample[]): boolean {
  const first = samples[0];
  const last = samples.at(-1);
  const velocity = first && last && last.t > first.t ? (last.y - first.y) / (last.t - first.t) : 0;
  if (velocity < -PUSH_BACK) return false;
  return dy > CLOSE_DISTANCE || (velocity > CLOSE_VELOCITY && dy >= MIN_FLING);
}

// 往上滑關閉提示（Toast）：提示只有 44px 高，門檻比全螢幕畫面小
const UP_CLOSE_DISTANCE = 16;
const UP_MIN_FLING = 4;

// 往上 1:1 跟著手指；往下越拉越吃力
export const upSwipeOffset = (dy: number): number => (dy <= 0 ? dy : damp(dy));

export function shouldDismissUp(dy: number, samples: Sample[]): boolean {
  const first = samples[0];
  const last = samples.at(-1);
  const velocity = first && last && last.t > first.t ? (last.y - first.y) / (last.t - first.t) : 0;
  if (velocity > PUSH_BACK) return false; // 往回推，不關
  return dy < -UP_CLOSE_DISTANCE || (velocity < -CLOSE_VELOCITY && dy <= -UP_MIN_FLING);
}
