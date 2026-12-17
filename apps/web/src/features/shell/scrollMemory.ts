// 換頁時的捲動位置（17 第四節）：返回時照瀏覽紀錄的那一筆還原，底部分頁之間照路徑還原。
// 只放不碰 DOM 的部分，好測；接 window 的地方在 TransitionRouter。

/** 底部分頁的首頁。彼此之間用 replace 切換（AppShell），不留瀏覽紀錄 */
const TAB_PATHS = new Set(['/', '/dishes', '/wishes', '/me']);

/** 內容還沒長到夠高時，最多等這麼久 */
export const RESTORE_TIMEOUT_MS = 5000;

export type ScrollAction = 'PUSH' | 'REPLACE' | 'POP';
export type ScrollSpot = { key: string; pathname: string; search: string };

export function createScrollMemory() {
  const byKey = new Map<string, number>();
  // search 一起記：分頁裡切換的那一段（例如「我的菜」的 ?view=dishes）不同，清單就不同，不能套同一個位置
  const byTab = new Map<string, { search: string; y: number }>();

  return {
    /** 離開 spot 時記下位置 */
    save(spot: ScrollSpot, y: number): void {
      byKey.set(spot.key, y);
      if (TAB_PATHS.has(spot.pathname)) byTab.set(spot.pathname, { search: spot.search, y });
    },
    /** 從 prev 換到 next 要捲到哪裡；null 是不動 */
    target(action: ScrollAction, prev: ScrollSpot, next: ScrollSpot): number | null {
      if (prev.pathname === next.pathname) return null;
      if (action === 'POP') return byKey.get(next.key) ?? 0;
      if (action === 'PUSH') return 0;
      // 分頁之間的 replace 才是切分頁；其他的 replace（寫完回動態、刪掉清單回想做…）不動
      if (!TAB_PATHS.has(prev.pathname) || !TAB_PATHS.has(next.pathname)) return null;
      const saved = byTab.get(next.pathname);
      return saved && saved.search === next.search ? saved.y : 0;
    },
  };
}

export type RestoreEnv = {
  y: () => number;
  /** 超出範圍時瀏覽器自己夾在最底 */
  scrollTo: (y: number) => void;
  /** 頁面高度變了就呼叫 */
  onResize: (cb: () => void) => () => void;
  /** 使用者碰了畫面、滾輪或鍵盤 */
  onUserInput: (cb: () => void) => () => void;
  after: (ms: number, cb: () => void) => () => void;
};

export type ScrollRestore = {
  /** 要離開這一頁了：停止還原，回傳這一頁該記下的位置 */
  leave: () => number;
};

// 清單還在讀、頁面不夠高時，捲不到原本的位置：先捲到目前的最底（清單接近底部會接著讀下一頁），
// 頁面每長高一次再捲一次，直到捲到、使用者自己動手，或等太久。
export function restoreScroll(target: number, env: RestoreEnv): ScrollRestore {
  let reached = false;
  let applied = 0;
  let cleanups: (() => void)[] = [];

  const stop = () => {
    cleanups.forEach((c) => c());
    cleanups = [];
  };
  const jump = () => {
    env.scrollTo(target);
    applied = env.y();
    reached = applied >= target - 1;
    if (reached) stop();
  };

  jump();
  if (!reached) cleanups = [env.onResize(jump), env.onUserInput(stop), env.after(RESTORE_TIMEOUT_MS, stop)];

  return {
    leave: () => {
      stop();
      const y = env.y();
      // 還沒捲到、位置也沒有人動過：原本要去的位置留著，下次回來再試
      return !reached && Math.abs(y - applied) < 1 ? target : y;
    },
  };
}
