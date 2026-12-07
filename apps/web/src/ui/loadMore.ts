// 分頁的清單捲到底時自動載入下一頁（無限捲動）：什麼時候該載入。
// 沒有下一頁、正在載入、上一次載入失敗（要等人按「再試一次」，不自動重試）都不載入。
export function shouldLoadMore(s: { hasNextPage: boolean; isFetchingNextPage: boolean; isFetchNextPageError: boolean }): boolean {
  return s.hasNextPage && !s.isFetchingNextPage && !s.isFetchNextPageError;
}

// 底部標記離畫面底部還有這麼遠就先載入，捲到底之前下一頁就接上了
export const LOAD_MORE_MARGIN_PX = 600;
