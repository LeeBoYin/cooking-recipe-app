// 動態（02 G）：feed_page 一頁一頁取，依 kind 分開。權限與排序都在資料庫，這裡只負責呼叫與轉換。
import { supabase } from './supabase.ts';
import type { Ancestor } from './links.ts';

export const FEED_PAGE_SIZE = 20;

export interface FeedPhoto {
  thumb_path: string;
  feed_path: string;
}

interface FeedBase {
  postId: string;
  authorId: string;
  authorName: string;
  publishedAt: string;
}

export interface FeedCookItem extends FeedBase {
  kind: 'cook';
  title: string;
  subtitle: string | null;
  body: string | null;
  photos: FeedPhoto[];
}

export interface FeedWishItem extends FeedBase {
  kind: 'wish';
  title: string;
  ancestor: Ancestor | null;
}

// 之後加新的 kind（例如 member_joined）就在這裡多一種，畫面依 kind 選卡片
export type FeedItem = FeedCookItem | FeedWishItem;

export interface FeedCursor {
  publishedAt: string;
  id: string;
}

export interface FeedPage {
  items: FeedItem[];
  // 沒有下一頁是 null
  next: FeedCursor | null;
}

interface CookPayload {
  title: string;
  subtitle: string | null;
  body: string | null;
  photos: FeedPhoto[];
}

interface WishPayload {
  title: string;
  ancestor: Ancestor | null;
}

export async function loadFeedPage(cursor: FeedCursor | null, limit = FEED_PAGE_SIZE): Promise<FeedPage> {
  const { data, error } = await supabase().rpc('feed_page', {
    p_before_published_at: cursor?.publishedAt,
    p_before_id: cursor?.id,
    p_limit: limit,
  });
  if (error) throw error;

  const items: FeedItem[] = [];
  for (const r of data) {
    const base = {
      postId: r.post_id,
      authorId: r.author_id,
      authorName: r.author_name ?? '',
      publishedAt: r.published_at,
    };
    if (r.kind === 'cook' && r.cook) {
      const c = r.cook as unknown as CookPayload;
      items.push({ ...base, kind: 'cook', title: c.title, subtitle: c.subtitle, body: c.body, photos: c.photos });
    } else if (r.kind === 'wish' && r.wish) {
      const w = r.wish as unknown as WishPayload;
      items.push({ ...base, kind: 'wish', title: w.title, ancestor: w.ancestor });
    }
  }

  // 下一頁的游標是這一頁依時間最舊的一筆（顯示順序會依規則調整，不能拿最後一筆）
  let next: FeedCursor | null = null;
  if (data[0]?.has_more) {
    const oldest = data.reduce((a, b) =>
      a.published_at < b.published_at || (a.published_at === b.published_at && a.post_id < b.post_id) ? a : b,
    );
    next = { publishedAt: oldest.published_at, id: oldest.post_id };
  }
  return { items, next };
}
