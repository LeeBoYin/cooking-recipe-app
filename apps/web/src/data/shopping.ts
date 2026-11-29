// 購物清單（廚房要買的東西）。權限由資料庫的 RLS 判斷，這裡只負責讀寫。
// 加入與「放進廚房」走資料庫函式；直接改的是勾選、名稱、備註和順序，也可以直接刪。
// 「快用完了」那幾項由資料庫的觸發器加進來，手機不用做事。
import { supabase } from './supabase.ts';
import type { Row } from './types.ts';
import type { StorageZone } from './pantry.ts';

export type ShoppingItem = Row<'shopping_items'>;

// id 由手機產生；同一種已經在清單上的不重複加（備註有給就更新）。
// 後面幾個只有「復原」刪掉的項目時才給；沒給順序就排在最後。
export type NewShoppingItem = { id: string; raw_name: string; ingredient_id: string | null; note?: string | null } &
  Partial<Pick<ShoppingItem, 'sort_key' | 'checked' | 'source' | 'pantry_item_id'>>;

export type ShoppingPatch = Partial<Pick<ShoppingItem, 'checked' | 'note' | 'raw_name' | 'ingredient_id' | 'sort_key'>>;

export async function listShoppingItems(kitchenId: string): Promise<ShoppingItem[]> {
  const { data, error } = await supabase()
    .from('shopping_items')
    .select('*')
    .eq('kitchen_id', kitchenId)
    .order('sort_key', { ascending: true })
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

// 改成清單上已經有的同一種會被唯一索引擋下來（錯誤代碼 23505）
export async function updateShoppingItem(id: string, patch: ShoppingPatch): Promise<void> {
  const { error } = await supabase().from('shopping_items').update(patch).eq('id', id).select('id').single();
  if (error) throw error;
}

// ids 最多一次 100 個（網址長度）
export async function deleteShoppingItems(ids: string[]): Promise<void> {
  const { error } = await supabase().from('shopping_items').delete().in('id', ids);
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
