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
