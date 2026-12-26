// 底部列 Home 的紅點什麼時候熄（02 G〈新動態紅點〉）：最新那一則朋友動態的卡片真的出現在畫面上。
import type { FeedItem, FeedStatus } from '../../data/feed.ts';

/** 已經載入的朋友動態裡最新的一則，比看到的位置新才回傳（和 feed_page 的游標同一個順序） */
export function unseenNewest(items: FeedItem[], me: string | undefined, seen: NonNullable<FeedStatus['seen']>): FeedItem | undefined {
  let newest: FeedItem | undefined;
  for (const i of items) {
    // 時節卡不算新動態（feed_status 也不算它）
    if (i.kind === 'seasonal' || i.authorId === me) continue;
    if (!newest || newer(i, newest.publishedAt, newest.postId)) newest = i;
  }
  return newest && newer(newest, seen.publishedAt, seen.id) ? newest : undefined;
}

/** 這一則比那個位置新（和 feed_page 的游標同一個順序） */
export const newer = (i: FeedItem, publishedAt: string, id: string) => i.publishedAt > publishedAt || (i.publishedAt === publishedAt && i.postId > id);

type Span = { top: number; bottom: number };

/**
 * 卡片露出得夠多時，回露出那一段的中間（用來檢查有沒有被蓋住）；不夠是 null。
 * 夠多是指半張卡片；卡片比畫面高時改成半個畫面
 */
export function seenPoint(card: Span, view: Span): number | null {
  const top = Math.max(card.top, view.top);
  const bottom = Math.min(card.bottom, view.bottom);
  const needed = Math.min(card.bottom - card.top, view.bottom - view.top) / 2;
  return bottom > top && bottom - top >= needed ? (top + bottom) / 2 : null;
}
