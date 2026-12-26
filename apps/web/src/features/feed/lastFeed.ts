// 重讀動態的結果怎麼放進已經載入的那一份（打開 App 先畫的上次動態、切分頁再回來；04 ADR-02）。純函式，方便測試。
// 已有的卡片就地更新、看不到的拿掉；新的不插進來，記在 held，由「有新的分享」提示，點了才載入。
import type { InfiniteData, QueryClient } from '@tanstack/react-query';
import type { FeedItem, FeedPage } from '../../data/feed.ts';
import { resetFeedNewSince } from './feedNewSince.ts';

type At = { publishedAt: string; id: string };
const at = (i: FeedItem): At => ({ publishedAt: i.publishedAt, id: i.postId });
// 和 feed_page 的游標同一個順序：先比發佈時間，再比編號
const older = (a: At, b: At) => a.publishedAt < b.publishedAt || (a.publishedAt === b.publishedAt && a.id < b.id);

/** 畫面上還是上次的，還沒重讀 */
export const isStaleFeed = (page: FeedPage | undefined): boolean => page?.last === 'shown' || page?.last === 'replace';

/** 上次的卡片有些比這次讀到的還舊：要再讀一頁，才分得出是被擠到後面還是看不到了 */
export const needsNextPage = (last: FeedPage, fresh: FeedPage): boolean =>
  !!fresh.next && last.items.some((i) => older(at(i), fresh.next!));

export function joinPages(a: FeedPage, b: FeedPage): FeedPage {
  return { items: [...a.items, ...b.items], next: b.next, avatars: { ...a.avatars, ...b.avatars } };
}

export function mergeLastFeed(last: FeedPage, fresh: FeedPage): FeedPage {
  const byId = new Map(fresh.items.map((i) => [i.postId, i]));
  const kept = last.items.flatMap((i) => byId.get(i.postId) ?? []);
  // 一張都沒留下：沒有正在看的位置，直接用新的
  if (kept.length === 0) return fresh;
  const known = new Set(last.items.map((i) => i.postId));
  const oldest = last.items.map(at).reduce((a, b) => (older(b, a) ? b : a));
  const added = fresh.items.filter((i) => !known.has(i.postId));
  // 比上次最舊的還舊：接在最下面，不會推到看得到的內容
  const tail = added.filter((i) => older(at(i), oldest));
  return { ...fresh, items: [...kept, ...tail], last: 'merged', ...(added.length > tail.length && { held: true }) };
}

/** 下拉重新整理：使用者自己要新的，這一次重讀直接換成新的。只算畫面上這一份：在別的分頁下拉不影響動態 */
export function replaceLastFeed(queryClient: QueryClient): void {
  queryClient.setQueriesData<InfiniteData<FeedPage>>({ queryKey: ['published-cooks', 'feed'], type: 'active' }, (data) => {
    if (!data) return data;
    // 重新載入動態：「新的」照現在看到哪裡重新算
    resetFeedNewSince();
    return { ...data, pages: data.pages.map((p) => (p.last === 'shown' ? { ...p, last: 'replace' as const } : { ...p, replace: true as const })) };
  });
}
