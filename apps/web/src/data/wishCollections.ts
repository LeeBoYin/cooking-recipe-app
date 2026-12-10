// 想做的清單（02 C〈清單〉、16 第五節〈想做與下次試試〉）：自己建的分組，只有本人讀寫；寫入一律經資料庫函式。
import { supabase } from './supabase.ts';
import { toCookError } from './cooks.ts';
import type { Row } from './types.ts';

export type WishCollectionRow = Row<'wish_collections'>;

// 想做頁的清單區塊：最近有加入想做的在前，順序、數量與封面由資料庫算
export interface WishCollection {
  id: string;
  name: string;
  openCount: number;
  doneCount: number;
  // 封面用的前 4 則（最近加入清單的在前）
  coverWishIds: string[];
}

export interface CollectionItem {
  collectionId: string;
  wishId: string;
  addedAt: string;
}

export async function listWishCollections(): Promise<WishCollection[]> {
  const { data, error } = await supabase().rpc('my_wish_collections');
  if (error) throw toCookError(error);
  return data.map((r) => ({
    id: r.id,
    name: r.name,
    openCount: r.open_count,
    doneCount: r.done_count,
    coverWishIds: r.cover_wish_ids ?? [],
  }));
}

// 自己每個清單放了哪些想做（RLS 只回自己的）；一則想做在哪些清單、清單頁要列哪些想做都從這裡算
export async function listCollectionItems(): Promise<CollectionItem[]> {
  const { data, error } = await supabase().from('wish_collection_items').select('collection_id, wish_id, created_at');
  if (error) throw toCookError(error);
  return data.map((r) => ({ collectionId: r.collection_id, wishId: r.wish_id, addedAt: r.created_at }));
}

export async function createWishCollection(id: string, name: string): Promise<WishCollectionRow> {
  const { data, error } = await supabase().rpc('create_wish_collection', { p_id: id, p_name: name });
  if (error) throw toCookError(error);
  return data as WishCollectionRow;
}

export async function renameWishCollection(id: string, name: string): Promise<WishCollectionRow> {
  const { data, error } = await supabase().rpc('rename_wish_collection', { p_id: id, p_name: name });
  if (error) throw toCookError(error);
  return data as WishCollectionRow;
}

export async function deleteWishCollection(id: string): Promise<void> {
  const { error } = await supabase().rpc('delete_wish_collection', { p_id: id });
  if (error) throw toCookError(error);
}

export async function restoreWishCollection(id: string): Promise<void> {
  const { error } = await supabase().rpc('restore_wish_collection', { p_id: id });
  if (error) throw toCookError(error);
}

// 加進、拿掉清單裡的想做；已經在的再加、不在的再拿掉都算成功。回傳實際改了幾則
export async function updateCollectionItems(
  collectionId: string,
  change: { add?: string[]; remove?: string[] },
): Promise<{ added: number; removed: number }> {
  const { data, error } = await supabase().rpc('update_wish_collection_items', {
    p_collection_id: collectionId,
    p_add: change.add ?? [],
    p_remove: change.remove ?? [],
  });
  if (error) throw toCookError(error);
  const row = data[0];
  return { added: row?.added ?? 0, removed: row?.removed ?? 0 };
}
