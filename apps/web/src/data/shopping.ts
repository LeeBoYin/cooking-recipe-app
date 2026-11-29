// 購物清單（廚房要買的東西）。權限由資料庫的 RLS 判斷，這裡只負責讀寫。
// 加入與「放進廚房」走資料庫函式；直接改的只有勾選和備註，也可以直接刪。
// 「快用完了」那幾項由資料庫的觸發器加進來，手機不用做事。
import { supabase } from './supabase.ts';
import type { Row } from './types.ts';
import type { StorageZone } from './pantry.ts';

export type ShoppingItem = Row<'shopping_items'>;

// id 由手機產生；同一種已經在清單上的不重複加（備註有給就更新）
export type NewShoppingItem = { id: string; raw_name: string; ingredient_id: string | null; note?: string | null };

export async function listShoppingItems(kitchenId: string): Promise<ShoppingItem[]> {
  const { data, error } = await supabase()
    .from('shopping_items')
    .select('*')
    .eq('kitchen_id', kitchenId)
    .order('created_at', { ascending: true })
    .order('id', { ascending: true });
  if (error) throw error;
  return data;
}

export async function addShoppingItems(kitchenId: string, items: NewShoppingItem[]): Promise<ShoppingItem[]> {
  const { data, error } = await supabase().rpc('add_shopping_items', { p_kitchen: kitchenId, p_items: items });
  if (error) throw error;
  return data;
}

export async function updateShoppingItem(id: string, patch: Partial<Pick<ShoppingItem, 'checked' | 'note'>>): Promise<ShoppingItem> {
  const { data, error } = await supabase().from('shopping_items').update(patch).eq('id', id).select('*').single();
  if (error) throw error;
  return data;
}

export async function deleteShoppingItem(id: string): Promise<void> {
  const { error } = await supabase().from('shopping_items').delete().eq('id', id);
  if (error) throw error;
}

// items 放進廚房、done 只從清單拿掉；兩組都從清單刪掉，全部成功或全部不做
export async function stockShoppingItems(
  kitchenId: string,
  items: { id: string; zone: StorageZone }[],
  done: string[],
): Promise<void> {
  const { error } = await supabase().rpc('stock_shopping_items', { p_kitchen: kitchenId, p_items: items, p_done: done });
  if (error) throw error;
}
