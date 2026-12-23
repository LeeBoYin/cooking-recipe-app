// 動態（02 G）：feed_page 一頁一頁取，依 kind 分開。權限與排序都在資料庫，這裡只負責呼叫與轉換。
import { supabase } from './supabase.ts';
import type { Ancestor } from './links.ts';
import { toCompanionSummary, toMyWish, type CookMyWish, type WishCompanionSummary } from './wishes.ts';
import { toFriendsCooked, toMyCooked, type CookMyCooked, type FriendsCooked, type RawMyCooked } from './myCooked.ts';

export const FEED_PAGE_SIZE = 20;

export interface FeedPhoto {
  thumb_path: string;
  feed_path: string;
  // 照片原本的長寬（舊資料或舊版的 feed_page 可能沒有）
  width?: number;
  height?: number;
}

export interface FeedBase {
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
  cookedOn: string;
  photos: FeedPhoto[];
  // 從某一則想做做出來的（看得到那則想做才是 true）
  fromWish: boolean;
  // 那則想做的菜名（和 fromWish 同一個條件才有）：有值時頭像列寫「做了想做的菜」
  fromWishTitle: string | null;
  // 作者發佈時請我來看（只有被請的人是 true）
  invitedMe: boolean;
  // 這是朋友第一次分享的紀錄（自己的、不是好友的是 false）
  firstShare: boolean;
  // 接著做的是誰的哪一道；看不到來源就是 null
  continued: { cookId: string; authorId: string; authorName: string; title: string } | null;
  // 我有沒有對得到的想做（自己的紀錄、沒對到是 null）
  myWish: CookMyWish | null;
  // 我有沒有做過同一道菜（自己的紀錄、沒對到是 null）
  myCooked: CookMyCooked | null;
  // 看得到的好友也做過同一道菜：人數、最近兩位的名字、最多三位的 ID（頭像用）；沒有就是 null
  friendsCooked: FriendsCooked | null;
}

export interface FeedWishItem extends FeedBase {
  kind: 'wish';
  title: string;
  // 動態的話（沒寫是 null）；備註永遠不給朋友
  shareText: string | null;
  ancestor: Ancestor | null;
  // 從朋友的哪一筆紀錄收進來（看得到那筆紀錄才有；有網址的想做沒有）
  sourceCookId: string | null;
  // 從誰的想做、誰的紀錄收進來（看得到那則想做、那筆紀錄才有）：標題寫成「小明 想做 阿美的薑母鴨」
  // kind：來源是朋友的想做（標題「也想做阿美想做的 薑母鴨」）還是朋友的紀錄（標題「想做 阿美的薑母鴨」）
  origin: { kind: 'wish' | 'cook'; authorId: string; authorName: string } | null;
  // 做出來了：那一筆紀錄（看得到才有）
  cooked: { cookId: string; title: string } | null;
  // 「也想做」「做過」的人數與名字、自己是否已經有同一則
  companions: WishCompanionSummary;
}

// 歡迎新朋友：作者是新朋友，relation 是看的人和新朋友的關係
// （self 自己、friend 好友、pending_sent 已送出邀請、pending_received 對方邀請過我、none 還不是好友）
export type WelcomeRelation = 'self' | 'friend' | 'pending_sent' | 'pending_received' | 'none' | 'unavailable';

export interface FeedWelcomeItem extends FeedBase {
  kind: 'member_joined';
  inviterId: string;
  inviterName: string;
  relation: WelcomeRelation;
}

// 每個月的時節卡：沒有作者（authorId、authorName 是空字串），不能按反應、留言
export interface FeedSeasonalItem extends FeedBase {
  kind: 'seasonal';
  year: number;
  month: number;
  title: string;
  body: string;
}

// 之後加新的 kind 就在這裡多一種，畫面依 kind 選卡片
export type FeedItem = FeedCookItem | FeedWishItem | FeedWelcomeItem | FeedSeasonalItem;

export interface FeedCursor {
  publishedAt: string;
  id: string;
}

export interface FeedPage {
  items: FeedItem[];
  // 沒有下一頁是 null
  next: FeedCursor | null;
  // 這一頁卡片上的人的大頭貼路徑：user_id → 路徑（沒有大頭貼是 null）
  avatars: Record<string, string | null>;
  // 打開 App 先畫上次的動態時才有（features/feed/lastFeed.ts）。shown：還是上次的；replace：同上，重讀後整份換掉；
  // merged：重讀過、照上次的順序
  last?: 'shown' | 'replace' | 'merged';
  // 重讀時有新的分享，還沒放進來
  held?: boolean;
  // 使用者自己要重新整理：下一次重讀整份換掉
  replace?: true;
}

interface CookPayload {
  title: string;
  subtitle: string | null;
  body: string | null;
  cooked_on: string;
  photos: FeedPhoto[];
  from_wish?: boolean;
  from_wish_title?: string | null;
  invited_me?: boolean;
  first_share?: boolean;
  continued?: { cook_id: string; author_id: string; author_name: string; title: string } | null;
  my_wish?: { wish_id: string; relation: string; added_at: string } | null;
  my_cooked?: RawMyCooked | null;
  friends_cooked?: { count: number; names: string[]; user_ids: string[] } | null;
}

export interface WishPayload {
  title: string;
  share_text: string | null;
  ancestor: Ancestor | null;
  cooked_cook_id: string | null;
  cooked_title: string | null;
  source_cook_id?: string | null;
  source_wish_author_id?: string | null;
  source_wish_author_name?: string | null;
  source_cook_author_id?: string | null;
  source_cook_author_name?: string | null;
  also_count?: number;
  also_name?: string | null;
  also_names?: string[];
  also_user_ids?: string[];
  cooked_count?: number;
  cooked_name?: string | null;
  cooked_names?: string[];
  cooked_user_ids?: string[];
  you_also?: boolean;
  you_cooked?: boolean;
  already_mine?: boolean;
}

interface WelcomePayload {
  inviter_id: string;
  inviter_name: string | null;
  relation: WelcomeRelation;
}

// 接著做的來源；看不到就沒有
function toContinued(c: CookPayload['continued']): FeedCookItem['continued'] {
  return c ? { cookId: c.cook_id, authorId: c.author_id, authorName: c.author_name, title: c.title } : null;
}

// 來源的作者：先看從哪一則想做收進來的，沒有（或看不到）再看從哪一筆紀錄收進來的
function toOrigin(w: WishPayload): FeedWishItem['origin'] {
  if (w.source_wish_author_id && w.source_wish_author_name) return { kind: 'wish', authorId: w.source_wish_author_id, authorName: w.source_wish_author_name };
  if (w.source_cook_author_id && w.source_cook_author_name) return { kind: 'cook', authorId: w.source_cook_author_id, authorName: w.source_cook_author_name };
  return null;
}

export function toWishItem(base: FeedBase, w: WishPayload): FeedWishItem {
  return {
    ...base,
    kind: 'wish',
    title: w.title,
    shareText: w.share_text,
    ancestor: w.ancestor,
    sourceCookId: w.ancestor ? null : (w.source_cook_id ?? null),
    origin: toOrigin(w),
    cooked: w.cooked_cook_id ? { cookId: w.cooked_cook_id, title: w.cooked_title ?? '' } : null,
    companions: toCompanionSummary(w),
  };
}

function toWelcomeItem(base: FeedBase, m: WelcomePayload): FeedWelcomeItem {
  return { ...base, kind: 'member_joined', inviterId: m.inviter_id, inviterName: m.inviter_name ?? '', relation: m.relation };
}

// 單一動態頁（02 G）：一則分享的想做、一張歡迎卡片。看不到（刪除、不分享了、封鎖）、不存在、是紀錄，都回 null
export async function loadPostCard(postId: string): Promise<FeedItem | null> {
  const { data, error } = await supabase().rpc('post_card', { p_post_id: postId });
  if (error) {
    // 網址上的編號格式不對：和不存在一樣
    if (error.code === '22P02') return null;
    throw error;
  }
  const r = data[0];
  if (!r) return null;
  const base = { postId: r.post_id, authorId: r.author_id, authorName: r.author_name ?? '', publishedAt: r.published_at };
  if (r.kind === 'wish' && r.wish) return toWishItem(base, r.wish as unknown as WishPayload);
  if (r.kind === 'member_joined' && r.member_joined) return toWelcomeItem(base, r.member_joined as unknown as WelcomePayload);
  return null;
}

export async function loadFeedPage(cursor: FeedCursor | null, limit = FEED_PAGE_SIZE): Promise<FeedPage> {
  const { data, error } = await supabase().rpc('feed_page', {
    p_before_published_at: cursor?.publishedAt,
    p_before_id: cursor?.id,
    p_limit: limit,
  });
  if (error) throw error;

  const items: FeedItem[] = [];
  const avatars: Record<string, string | null> = {};
  for (const r of data) {
    Object.assign(avatars, r.avatars as Record<string, string | null> | null);
    const base = {
      postId: r.post_id,
      authorId: r.author_id ?? '',
      authorName: r.author_name ?? '',
      publishedAt: r.published_at,
    };
    if (r.kind === 'cook' && r.cook) {
      const c = r.cook as unknown as CookPayload;
      items.push({ ...base, kind: 'cook', title: c.title, subtitle: c.subtitle, body: c.body, cookedOn: c.cooked_on, photos: c.photos, fromWish: c.from_wish === true, fromWishTitle: c.from_wish_title ?? null, invitedMe: c.invited_me === true, firstShare: c.first_share === true, continued: toContinued(c.continued), myWish: toMyWish(c.my_wish), myCooked: toMyCooked(c.my_cooked), friendsCooked: toFriendsCooked(c.friends_cooked) });
    } else if (r.kind === 'wish' && r.wish) {
      items.push(toWishItem(base, r.wish as unknown as WishPayload));
    } else if (r.kind === 'member_joined' && r.member_joined) {
      items.push(toWelcomeItem(base, r.member_joined as unknown as WelcomePayload));
    } else if (r.kind === 'seasonal' && r.seasonal) {
      const s = r.seasonal as unknown as { year: number; month: number; title: string; body: string };
      items.push({ ...base, kind: 'seasonal', year: s.year, month: s.month, title: s.title, body: s.body });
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
  return { items, next, avatars };
}

export interface FeedStatus {
  // 動態最新的一則（含自己的）：「有新的分享」用
  latest: { postId: string; publishedAt: string } | null;
  // 有沒看到的朋友動態：底部列的紅點
  hasNew: boolean;
  // 看到哪裡；還沒記過是 null
  seen: FeedCursor | null;
}

// 很輕的讀取：每分鐘與回到 App 時查一次
export async function loadFeedStatus(): Promise<FeedStatus> {
  const { data, error } = await supabase().rpc('feed_status');
  if (error) throw error;
  const r = data[0];
  return {
    latest: r?.latest_post_id ? { postId: r.latest_post_id, publishedAt: r.latest_published_at } : null,
    hasNew: r?.has_new === true,
    seen: r?.seen_published_at ? { publishedAt: r.seen_published_at, id: r.seen_post_id } : null,
  };
}

// 不帶 ID：第一次畫出動態時記起點。帶 ID：那一則朋友動態看到了（只會往前）
export async function markFeedSeen(postId?: string): Promise<void> {
  const { error } = await supabase().rpc('mark_feed_seen', { p_post_id: postId });
  if (error) throw error;
}

// 近況卡片（02 G）：沒看過的朋友紀錄夠多時的作者與照片
export interface FeedRecap {
  // 有沒看過紀錄的朋友，最新的在前
  authors: { id: string; name: string }[];
  // 新的在前，最多 6 筆
  cooks: { cookId: string; authorId: string; authorName: string; title: string; photos: FeedPhoto[] }[];
}

// 只讀，不算看過（看到哪裡由 markFeedRecapSeen 記）。沒有卡片、還沒記過看到哪裡（新使用者）都回 null
export async function loadFeedRecap(): Promise<FeedRecap | null> {
  const { data, error } = await supabase().rpc('feed_recap_peek');
  if (error) throw error;
  const r = data as unknown as {
    authors: FeedRecap['authors'];
    cooks: { cook_id: string; author_id: string; author_name: string; title: string; photos: FeedPhoto[] }[];
  } | null;
  if (!r) return null;
  return {
    authors: r.authors,
    cooks: r.cooks.map((c) => ({ cookId: c.cook_id, authorId: c.author_id, authorName: c.author_name, title: c.title, photos: c.photos })),
  };
}

// 近況卡片（或「沒有卡片」的結果）已經畫在動態上之後才呼叫：資料庫記下「看到這裡」，之後只算比這個時間新的
export async function markFeedRecapSeen(): Promise<void> {
  const { error } = await supabase().rpc('mark_feed_recap_seen');
  if (error) throw error;
}
