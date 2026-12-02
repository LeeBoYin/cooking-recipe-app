// 想做（16 第五節〈想做與下次試試〉）。階段一不含分享與朋友的來源。
import { currentUserId } from './account.ts';
import { supabase } from './supabase.ts';
import { toCookError } from './cooks.ts';
import type { Ancestor } from './links.ts';
import type { Row } from './types.ts';

export type Wish = Row<'wishes'>;
// 想做清單用：連同來自哪個網址（祖先）一起讀
export type WishWithAncestor = Wish & { ancestors: Ancestor | null };

export interface AddWishInput {
  // 手機產生的 UUID v7；重送同一個 ID 不會產生兩筆
  id: string;
  title: string;
  note?: string | null;
  ancestorId?: string;
  dishId?: string;
  sourceCookId?: string;
}

export async function addWish(input: AddWishInput): Promise<Wish> {
  const { data, error } = await supabase().rpc('add_wish', {
    p_id: input.id,
    p_title: input.title,
    p_note: input.note ?? undefined,
    p_ancestor_id: input.ancestorId,
    p_dish_id: input.dishId,
    p_source_cook_id: input.sourceCookId,
  });
  if (error) throw toCookError(error);
  return data as Wish;
}

export async function deleteWish(id: string): Promise<void> {
  const { error } = await supabase().rpc('delete_wish', { p_id: id });
  if (error) throw toCookError(error);
}

export async function restoreWish(id: string): Promise<Wish> {
  const { data, error } = await supabase().rpc('restore_wish', { p_id: id });
  if (error) throw toCookError(error);
  return data as Wish;
}

// 想做的清單（新的在前）。deleted = true 是「最近刪除」
export async function listWishes(options: { deleted?: boolean } = {}): Promise<WishWithAncestor[]> {
  // 朋友分享出去的想做也讀得到，所以要明確限定自己的
  const userId = await currentUserId();
  let query = supabase().from('wishes').select('*, ancestors(*)').eq('user_id', userId);
  query = options.deleted ? query.not('deleted_at', 'is', null) : query.is('deleted_at', null);
  const { data, error } = await query.order(options.deleted ? 'deleted_at' : 'created_at', { ascending: false });
  if (error) throw error;
  return data as WishWithAncestor[];
}

// 只能改自己想做的 note（RLS 與欄位授權都限制）
export async function updateWishNote(id: string, note: string | null): Promise<Wish> {
  const { data, error } = await supabase().from('wishes').update({ note }).eq('id', id).select('*').single();
  if (error) throw error;
  return data;
}
