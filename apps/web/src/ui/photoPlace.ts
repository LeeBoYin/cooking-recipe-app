// 照片輪播看到哪一張（17〈照片位置接得上〉）：動態的卡片和從它點進去的一筆紀錄頁共用同一個位置，來回都停在同一張。
// 記照片的路徑，不記第幾張：重新排序後還對得到同一張。停在第一張時記 null，編輯換了代表照後照樣從第一張開始。
// 只在這次開啟 App 期間有效。這裡只放不碰 DOM 的部分，接輪播的地方在 usePhotoPlace。
const places = new Map<string, string | null>();

/** 從動態的卡片點進一筆紀錄時，換頁帶的 state */
export const FROM_FEED = { fromFeed: true } as const;

export const feedPlaceKey = (cookId: string): string => `feed:${cookId}`;

/** 一筆紀錄頁用哪個位置：從動態進來的和卡片共用；其他入口照瀏覽紀錄的那一筆各記各的，不影響動態 */
export function cookPlaceKey(cookId: string, location: { key: string; state: unknown }): string {
  const fromFeed = (location.state as { fromFeed?: unknown } | null)?.fromFeed === true;
  return fromFeed ? feedPlaceKey(cookId) : `entry:${location.key}:${cookId}`;
}

export function rememberPlace(key: string, paths: string[], index: number): void {
  places.set(key, index > 0 ? (paths[index] ?? null) : null);
}

/** 上次停的是現在的第幾張；沒看過、或那張已經不在了就是第一張 */
export function placeIndex(key: string, paths: string[]): number {
  const path = places.get(key);
  return path ? Math.max(0, paths.indexOf(path)) : 0;
}
