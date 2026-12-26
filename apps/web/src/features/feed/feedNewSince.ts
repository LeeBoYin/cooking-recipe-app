// 收合卡片上「新的」照哪個位置算（02 G〈同一天的分享收成一張〉）：動態載入時的「看到哪裡」，定下來就不變。
// 點進去再回來、背景重讀都沿用；重新載入動態（有新的分享、下拉重新整理、自己剛發佈、重開 App）才重新定。
import type { FeedCursor } from '../../data/feed.ts';

const snapshots = new Map<string, FeedCursor | null>();

export function resetFeedNewSince(): void {
  snapshots.clear();
}

/** seen：還沒讀到是 undefined，還沒記過是 null。ready：動態畫出來了 */
export function feedNewSince(userId: string | undefined, seen: FeedCursor | null | undefined, ready: boolean): FeedCursor | null {
  if (!userId) return null;
  if (ready && seen !== undefined && !snapshots.has(userId)) snapshots.set(userId, seen);
  return snapshots.get(userId) ?? null;
}
