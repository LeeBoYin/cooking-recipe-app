// 想做（16 第五節〈想做與下次試試〉）。想做這張表只有本人讀得到；朋友分享出去的想做由動態（feed_page）拿，不含備註。
import { currentUserId } from './account.ts';
import { getIdentityName } from './account.ts';
import { supabase } from './supabase.ts';
import { listDraftCovers, toCookError } from './cooks.ts';
import type { Ancestor } from './links.ts';
import type { Row } from './types.ts';

export type Wish = Row<'wishes'>;
// 想做卡片上引用的紀錄：做過了的那筆、從朋友收進來的那筆（看不到就是 null）
export interface WishCookRef {
  id: string;
  title: string;
  cooked_on: string;
  thumb_path: string | null;
  // 別人的紀錄才有，顯示「阿美的紀錄」
  authorName: string | null;
}
// 想做清單用：連同來自哪個網址（祖先）、做過了的紀錄、來源紀錄一起讀
export type WishWithAncestor = Wish & { ancestors: Ancestor | null; cooked: WishCookRef | null; source: WishCookRef | null };

export interface AddWishInput {
  // 手機產生的 UUID v7；重送同一個 ID 不會產生兩筆
  id: string;
  title: string;
  note?: string | null;
  ancestorId?: string;
  dishId?: string;
  // 從朋友的哪一筆紀錄收進來
  sourceCookId?: string;
  // 同時分享到動態，與動態的話（分享時才用）
  shared?: boolean;
  shareText?: string | null;
}

export async function addWish(input: AddWishInput): Promise<Wish> {
  const { data, error } = await supabase().rpc('add_wish', {
    p_id: input.id,
    p_title: input.title,
    p_note: input.note ?? undefined,
    p_ancestor_id: input.ancestorId,
    p_dish_id: input.dishId,
    p_source_cook_id: input.sourceCookId,
    p_shared: input.shared ?? false,
    p_share_text: input.shared ? (input.shareText ?? undefined) : undefined,
  });
  if (error) throw toCookError(error);
  return data as Wish;
}

// 之後才分享、取消分享、改動態的話。shareText 沒給就沿用原本的，給空字串是清掉
export async function setWishShared(id: string, shared: boolean, shareText?: string): Promise<Wish> {
  const { data, error } = await supabase().rpc('set_wish_shared', {
    p_id: id,
    p_shared: shared,
    p_share_text: shareText,
  });
  if (error) throw toCookError(error);
  return data as Wish;
}

export async function deleteWish(id: string): Promise<void> {
  const { error } = await supabase().rpc('delete_wish', { p_id: id });
  if (error) throw toCookError(error);
}

// 先標成做過了（不寫紀錄）與復原
export async function markWishDone(id: string): Promise<Wish> {
  const { data, error } = await supabase().rpc('mark_wish_done', { p_id: id });
  if (error) throw toCookError(error);
  return data as Wish;
}

export async function unmarkWishDone(id: string): Promise<Wish> {
  const { data, error } = await supabase().rpc('unmark_wish_done', { p_id: id });
  if (error) throw toCookError(error);
  return data as Wish;
}

export async function restoreWish(id: string): Promise<Wish> {
  const { data, error } = await supabase().rpc('restore_wish', { p_id: id });
  if (error) throw toCookError(error);
  return data as Wish;
}

// 想做的清單（新的在前）。deleted = true 是「最近刪除」
export async function listWishes(options: { deleted?: boolean } = {}): Promise<WishWithAncestor[]> {
  const userId = await currentUserId();
  let query = supabase().from('wishes').select('*, ancestors(*)').eq('user_id', userId);
  query = options.deleted ? query.not('deleted_at', 'is', null) : query.is('deleted_at', null);
  const { data, error } = await query.order(options.deleted ? 'deleted_at' : 'created_at', { ascending: false });
  if (error) throw error;
  const rows = data as (Wish & { ancestors: Ancestor | null })[];
  const refs = await loadCookRefs(
    rows.flatMap((w) => [w.cooked_cook_id, w.source_cook_id].filter((id): id is string => Boolean(id))),
    userId,
  );
  return rows.map((w) => ({
    ...w,
    cooked: (w.cooked_cook_id && refs.get(w.cooked_cook_id)) || null,
    source: (w.source_cook_id && refs.get(w.source_cook_id)) || null,
  }));
}

// 一批紀錄的標題、日期、代表照；看不到的紀錄（RLS）不會回來
export async function loadCookRefs(ids: string[], userId: string): Promise<Map<string, WishCookRef>> {
  const out = new Map<string, WishCookRef>();
  const unique = [...new Set(ids)];
  if (unique.length === 0) return out;
  const { data, error } = await supabase().from('cooks').select('id, title, cooked_on, user_id').in('id', unique).is('deleted_at', null);
  if (error) throw error;
  const covers = await listDraftCovers(data.map((c) => c.id));
  const names = new Map<string, string | null>();
  await Promise.all(
    [...new Set(data.map((c) => c.user_id).filter((u): u is string => Boolean(u) && u !== userId))].map(async (u) => {
      names.set(u, await getIdentityName(u).catch(() => null));
    }),
  );
  for (const c of data) {
    out.set(c.id, {
      id: c.id,
      title: c.title,
      cooked_on: c.cooked_on,
      thumb_path: covers[c.id] ?? null,
      authorName: c.user_id && c.user_id !== userId ? (names.get(c.user_id) ?? null) : null,
    });
  }
  return out;
}

// 只能改自己想做的 note（RLS 與欄位授權都限制）
export async function updateWishNote(id: string, note: string | null): Promise<Wish> {
  const { data, error } = await supabase().from('wishes').update({ note }).eq('id', id).select('*').single();
  if (error) throw error;
  return data;
}

// 動態上的想做：從朋友的哪一筆紀錄收進來（看不到那筆紀錄、或已刪除時是 null）
export async function loadWishSourceRef(cookId: string): Promise<WishCookRef | null> {
  const userId = await currentUserId();
  return (await loadCookRefs([cookId], userId)).get(cookId) ?? null;
}
