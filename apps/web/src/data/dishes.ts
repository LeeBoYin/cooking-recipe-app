// 一道菜的字典：打菜名時的建議、從文字找菜名。比對在資料庫做（suggest_dish_names、dish_name_in_text）
import { supabase } from './supabase.ts';

// 打菜名時的建議：自己做過的菜名在前，再來是字典的名稱與別名（回字典的菜名）
export async function suggestDishNames(query: string, limit = 5): Promise<string[]> {
  if (query.trim() === '') return [];
  const { data, error } = await supabase().rpc('suggest_dish_names', { p_query: query, p_limit: limit });
  if (error) throw error;
  return data;
}

// 文字（例：祖先的標題）裡最長的字典菜名或別名，回字典的菜名；沒有就是 null
export async function dishNameInText(text: string): Promise<string | null> {
  if (text.trim() === '') return null;
  const { data, error } = await supabase().rpc('dish_name_in_text', { p_text: text });
  if (error) throw error;
  return data;
}
