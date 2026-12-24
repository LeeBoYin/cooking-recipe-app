// 回報截圖、公開分享頁預覽圖共用的清理迴圈：一批一批要「該刪的檔案」，刪到沒有為止。
export const STALE_BATCH = 100;

export interface StaleShots {
  list(limit: number): Promise<string[]>;
  remove(paths: string[]): Promise<number>; // 回傳實際刪掉幾個
}

export async function removeAllStale(deps: StaleShots, maxBatches = 100): Promise<number> {
  let removed = 0;
  for (let i = 0; i < maxBatches; i++) {
    const paths = await deps.list(STALE_BATCH);
    if (paths.length === 0) break;
    const count = await deps.remove(paths);
    removed += count;
    // 一個都刪不掉就停，不然會一直拿到同一批
    if (count === 0 || paths.length < STALE_BATCH) break;
  }
  return removed;
}
