// 手指按下一張卡片或一格照片時先讀它指向的紀錄。
// 滑動捲動也會先 pointerdown，所以按下後等一下才讀：這段時間內手指移動超過幾 px（要捲動了）或被瀏覽器接手（pointercancel）就不讀；
// 放開（點下去）時還沒讀的馬上讀。已經發出的請求不取消，捲動中途到了也只是先放進快取。
export const PRESS_DELAY_MS = 50;
export const PRESS_SLOP_PX = 8;

interface Timers {
  set: (fn: () => void, ms: number) => unknown;
  clear: (handle: unknown) => void;
}

export interface PressPrefetch {
  down: (x: number, y: number) => void;
  move: (x: number, y: number) => void;
  up: () => void;
  cancel: () => void;
}

export function createPressPrefetch(
  fire: () => void,
  timers: Timers = { set: (fn, ms) => setTimeout(fn, ms), clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>) },
  delay = PRESS_DELAY_MS,
  slop = PRESS_SLOP_PX,
): PressPrefetch {
  let handle: unknown = null;
  let startX = 0;
  let startY = 0;
  const stop = () => {
    if (handle !== null) timers.clear(handle);
    handle = null;
  };
  return {
    down(x, y) {
      stop();
      startX = x;
      startY = y;
      handle = timers.set(() => {
        handle = null;
        fire();
      }, delay);
    },
    move(x, y) {
      if (handle !== null && Math.hypot(x - startX, y - startY) > slop) stop();
    },
    up() {
      if (handle === null) return;
      stop();
      fire();
    },
    cancel: stop,
  };
}
