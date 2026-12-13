// 朋友的頁面（02 I、16 社群）。打不打得開、看得到哪些都由資料庫判斷，這裡只負責呼叫與轉換。
import type { MyDish } from './cooks.ts';
import { toWishItem, type FeedCursor, type FeedWishItem, type WishPayload } from './feed.ts';
import type { Ancestor } from './links.ts';
import { supabase } from './supabase.ts';

export interface PersonProfile {
  displayName: string;
  bio: string | null;
  // 我有沒有設不看他的動態（「選項」面板用）
  muted: boolean;
  // 我有沒有設不收他的「請你來看」（「選項」面板用）
  lookMuted: boolean;
}

// 不是好友、彼此有封鎖、帳號停用、網址上的編號格式不對：都回 null
export async function getPersonPage(userId: string): Promise<PersonProfile | null> {
  const { data, error } = await supabase().rpc('person_page', { p_user_id: userId });
  if (error) {
    if (error.code === '22P02') return null;
    throw error;
  }
  const row = data[0];
  return row ? { displayName: row.display_name, bio: row.bio, muted: row.muted, lookMuted: row.look_muted } : null;
}

// 他做過的菜：欄位和「我的菜」相同，只算我看得到的紀錄
export async function listPersonDishes(userId: string): Promise<MyDish[]> {
  const { data, error } = await supabase().rpc('person_dishes', { p_user_id: userId });
  if (error) throw error;
  return data as unknown as MyDish[];
}

export interface PersonWishPage {
  items: FeedWishItem[];
  // 沒有下一頁是 null
  next: FeedCursor | null;
}

export async function loadPersonWishes(userId: string, cursor: FeedCursor | null): Promise<PersonWishPage> {
  const { data, error } = await supabase().rpc('person_wishes', {
    p_user_id: userId,
    p_before_published_at: cursor?.publishedAt,
    p_before_id: cursor?.id,
  });
  if (error) throw error;
  const items = data.map((r) =>
    toWishItem(
      { postId: r.post_id, authorId: r.author_id, authorName: r.author_name ?? '', publishedAt: r.published_at },
      r.wish as unknown as WishPayload,
    ),
  );
  const last = data.at(-1);
  return { items, next: last?.has_more ? { publishedAt: last.published_at, id: last.post_id } : null };
}

export const SHARED_KINDS = ['both_cooked', 'i_cooked_they_want', 'they_cooked_i_want', 'both_want'] as const;
export type SharedKind = (typeof SHARED_KINDS)[number];

// 一邊的那一筆：紀錄或想做擇一
export interface SharedItem {
  cookId: string | null;
  wishId: string | null;
  // 照片的路徑（要簽名）；沒有照片時 thumbUrl 是祖先的縮圖網址
  thumbPath: string | null;
  thumbUrl: string | null;
  // 紀錄的發佈時間，或想做收進來的時間
  at: string;
  // 紀錄的做法和心得開頭（純文字）
  excerpt: string | null;
  // 想做的一句話：他的是分享到動態的話、我的是備註（資料庫不回他的備註）
  wishText: string | null;
  // 做過了但沒有可以看的紀錄
  markedOnly: boolean;
  ancestor: Ancestor | null;
  // 想做是從哪一筆紀錄收進來的（看得到才有）
  sourceCookId: string | null;
}

export interface SharedDish {
  kind: SharedKind;
  key: string;
  name: string;
  // 這道菜兩邊最近的一筆；接著載的游標
  latestAt: string;
  theirs: SharedItem;
  mine: SharedItem;
}

export interface SharedCursor {
  at: string;
  key: string;
}

async function loadShared(
  userId: string,
  args: { kind?: SharedKind; limit: number; before?: SharedCursor | null },
): Promise<SharedDish[]> {
  const { data, error } = await supabase().rpc('shared_dishes', {
    p_user_id: userId,
    p_kind: args.kind,
    p_limit: args.limit,
    p_before: args.before ? { at: args.before.at, key: args.before.key } : undefined,
  });
  if (error) throw error;
  return data.map((r) => ({
    kind: r.kind as SharedKind,
    key: r.dish_key,
    name: r.dish_name,
    latestAt: r.latest_at,
    theirs: {
      cookId: r.their_cook_id,
      wishId: r.their_wish_id,
      thumbPath: r.their_thumb_path,
      thumbUrl: r.their_thumb_url,
      at: r.their_at,
      excerpt: r.their_excerpt,
      wishText: r.their_share_text,
      markedOnly: r.their_marked_only,
      ancestor: r.their_ancestor as unknown as Ancestor | null,
      sourceCookId: r.their_source_cook_id,
    },
    mine: {
      cookId: r.my_cook_id,
      wishId: r.my_wish_id,
      thumbPath: r.my_thumb_path,
      thumbUrl: r.my_thumb_url,
      at: r.my_at,
      excerpt: r.my_excerpt,
      wishText: r.my_note,
      markedOnly: r.my_marked_only,
      ancestor: r.my_ancestor as unknown as Ancestor | null,
      sourceCookId: r.my_source_cook_id,
    },
  }));
}

// 朋友的頁面上每組露幾道
export const SHARED_PREVIEW = 3;

// 我們之間的四組：每組多拿一道，只用來判斷要不要放「看全部」。已經照組的順序排好
export function listSharedDishes(userId: string): Promise<SharedDish[]> {
  return loadShared(userId, { limit: SHARED_PREVIEW + 1 });
}

export interface SharedPage {
  items: SharedDish[];
  // 沒有下一頁是 null
  next: SharedCursor | null;
}

const SHARED_PAGE = 20;

// 一組的頁面：多拿一道判斷有沒有下一頁
export async function loadSharedGroup(userId: string, kind: SharedKind, before: SharedCursor | null): Promise<SharedPage> {
  const rows = await loadShared(userId, { kind, limit: SHARED_PAGE + 1, before });
  const items = rows.slice(0, SHARED_PAGE);
  const last = items.at(-1);
  return { items, next: rows.length > SHARED_PAGE && last ? { at: last.latestAt, key: last.key } : null };
}
