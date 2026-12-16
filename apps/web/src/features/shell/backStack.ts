// 從 App 外面直接打開內頁（點推播、分享連結、加到主畫面後冷啟動）時，這一頁是這個分頁的第一筆瀏覽紀錄，
// 沒有上一頁可以退：內頁沒有底部分頁列，返回鍵和 iPhone 的左滑都會沒反應。
// 這時先把這一筆換成動態、再把內頁推上去，返回就回到動態。只放不碰 DOM 的純函式，好測；做的地方在 TransitionRouter。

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
