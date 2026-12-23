// 從 App 外面直接打開內頁（點推播、分享連結、加到主畫面後冷啟動）時，這一頁是這個分頁的第一筆瀏覽紀錄，
// 沒有上一頁可以退：內頁沒有底部分頁列，返回鍵和 iPhone 的左滑都會沒反應。
// 這時先把這一筆換成動態、再把內頁推上去，返回就回到動態。
// 但墊的那一筆不一定退得到：iOS 主畫面版被推播打開時，更底下還有一頁空白頁，navigate(-1) 會直接退到那裡。
// 所以在墊出來的那一頁按返回，不退瀏覽紀錄，改成把這一筆換成動態。iPhone 的左滑手勢攔不到。
// Android 的返回也走這裡：Chrome 的返回會跳過使用者還沒點過畫面就墊的那一筆，直接離開 App。
// 只放不碰 DOM 的純函式，好測；做的地方在 TransitionRouter。

/** react-router 在每一筆瀏覽紀錄的 state 裡記 idx（這個分頁的第幾筆）；從外面打開的新一筆還沒有 */
function rawIdx(state: unknown): number | null {
  const idx = (state as { idx?: unknown } | null)?.idx;
  return typeof idx === 'number' ? idx : null;
}

/** 剛從外面打開、而且是內頁：要在底下墊一筆動態（在 react-router 建立瀏覽紀錄之前判斷） */
export function needsFeedBelow(state: unknown, pathname: string, isInner: (pathname: string) => boolean): boolean {
  return rawIdx(state) === null && isInner(pathname);
}

/** App 內還有上一頁可以退（第 0 筆就沒有） */
export function hasInAppBack(state: unknown): boolean {
  return (rawIdx(state) ?? 0) > 0;
}

// 「底下那一筆動態是墊的」記在這個分頁（sessionStorage）：重新整理、換新版重新載入後還要算數
const FEED_BELOW_KEY = 'feed_below';
type FlagStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;

/** 每次從外面打開（新的一筆，還沒有 idx）都重新記；重新整理不動 */
export function rememberFeedBelow(store: FlagStore, state: unknown, feedBelow: boolean): void {
  if (rawIdx(state) !== null) return;
  try {
    if (feedBelow) store?.setItem(FEED_BELOW_KEY, '1');
    else store?.removeItem(FEED_BELOW_KEY);
  } catch {
    /* 記不了就照瀏覽紀錄返回 */
  }
}

/** 現在是不是停在墊出來的那一頁（第 1 筆） */
export function isAboveFeedBelow(store: FlagStore, state: unknown): boolean {
  if (rawIdx(state) !== 1) return false;
  try {
    return store?.getItem(FEED_BELOW_KEY) === '1';
  } catch {
    return false;
  }
}

/** 這次返回要不要改成換到動態：在墊出來的那一頁往回退一步。只回答一次 */
export function takeExitToFeed(store: FlagStore, state: unknown, delta: number): boolean {
  if (delta !== -1 || !isAboveFeedBelow(store, state)) return false;
  try {
    store?.removeItem(FEED_BELOW_KEY);
    return true;
  } catch {
    return false;
  }
}
