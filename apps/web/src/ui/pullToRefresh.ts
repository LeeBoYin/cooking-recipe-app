// 下拉重新整理的手勢判斷（17 第七節〈下拉重新整理〉）：純函式，元件只負責接事件與畫面。

export const PULL_THRESHOLD = 64; // 拉到這個距離（畫面上內容往下移的量）放開才重新整理
export const HOLD_OFFSET = 56; // 重新整理中，內容停在圓圈下方的位置
export const MAX_PULL = 160; // 阻力的上限：再怎麼拉也到不了
export const DIRECTION_SLOP = 8; // 手指先移動超過這個距離才判斷方向
export const AXIS_RATIO = 1.2; // 直向要比橫向多 1.2 倍以上才算直向

// 阻力：一開始約是手指移動距離的一半，越拉越重（指數逼近 MAX_PULL，斜率從 0.5 往 0 遞減）
export function pullDistance(fingerDy: number): number {
  if (fingerDy <= 0) return 0;
  return MAX_PULL * (1 - Math.exp((-0.5 * fingerDy) / MAX_PULL));
}

// 圓圈的弧線畫到幾成（0～1）
export function pullProgress(distance: number): number {
  return Math.min(Math.max(distance / PULL_THRESHOLD, 0), 1);
}

export function reachedThreshold(distance: number): boolean {
  return distance >= PULL_THRESHOLD;
}

export type PullIntent = 'wait' | 'pull' | 'ignore';

// 手指從按下去到現在的位移，判斷是不是「直向往下拉」：
// 還沒移動夠遠 → 再等；橫向或往上 → 不接手（橫滑照片、一般捲動照舊）；直向往下 → 接手
export function classifyPull(dx: number, dy: number): PullIntent {
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  if (Math.max(ax, ay) < DIRECTION_SLOP) return 'wait';
  if (dy > 0 && ay > ax * AXIS_RATIO) return 'pull';
  return 'ignore';
}

export type PullStartInput = {
  touches: number; // 手指數
  scrollTop: number; // 整頁的捲動位置
  busy: boolean; // 正在重新整理
  modalOpen: boolean; // 底部面板或對話框開著
  innerScrolled: boolean; // 手指碰到的區塊自己捲離了最上面
};

// 只有一指、整頁在最上面、沒有在重新整理、沒有面板、碰到的區塊沒捲動過，才開始
export function canStartPull(i: PullStartInput): boolean {
  return i.touches === 1 && i.scrollTop <= 0 && !i.busy && !i.modalOpen && !i.innerScrolled;
}
