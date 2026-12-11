// 朋友的頁面（02 I、16 社群）。打不打得開、看得到哪些都由資料庫判斷，這裡只負責呼叫與轉換。
import type { MyDish } from './cooks.ts';
import { toWishItem, type FeedCursor, type FeedWishItem, type WishPayload } from './feed.ts';
import { supabase } from './supabase.ts';

export interface PersonProfile {
  displayName: string;
  bio: string | null;
  // 我有沒有設不看他的動態（「⋯」面板用）
  muted: boolean;
}

// 不是好友、彼此有封鎖、帳號停用、網址上的編號格式不對：都回 null
export async function getPersonPage(userId: string): Promise<PersonProfile | null> {
  const { data, error } = await supabase().rpc('person_page', { p_user_id: userId });
  if (error) {
    if (error.code === '22P02') return null;
    throw error;
  }
  const row = data[0];
  return row ? { displayName: row.display_name, bio: row.bio, muted: row.muted } : null;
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

export type SharedKind = 'both_cooked' | 'i_cooked_they_want' | 'they_cooked_i_want' | 'both_want';

// 一邊的那一筆：紀錄或想做擇一；縮圖是照片的路徑（要簽名）或祖先的網址，都沒有就畫菜名的第一個字
export interface SharedItem {
  cookId: string | null;
  wishId: string | null;
  thumbPath: string | null;
  thumbUrl: string | null;
}

export interface SharedDish {
  kind: SharedKind;
  key: string;
  name: string;
  theirs: SharedItem;
  mine: SharedItem;
}

// 我們之間：已經照組的順序排好
export async function listSharedDishes(userId: string): Promise<SharedDish[]> {
  const { data, error } = await supabase().rpc('shared_dishes', { p_user_id: userId });
  if (error) throw error;
  return data.map((r) => ({
    kind: r.kind as SharedKind,
    key: r.dish_key,
    name: r.dish_name,
    theirs: { cookId: r.their_cook_id, wishId: r.their_wish_id, thumbPath: r.their_thumb_path, thumbUrl: r.their_thumb_url },
    mine: { cookId: r.my_cook_id, wishId: r.my_wish_id, thumbPath: r.my_thumb_path, thumbUrl: r.my_thumb_url },
  }));
}
