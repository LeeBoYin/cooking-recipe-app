// 一道菜的字典：打菜名時的建議。字典是公開讀取的（階段一只讀名稱）。
import { supabase } from './supabase.ts';

// 菜名包含輸入文字的幾道菜，短的排前面（例：打「紅燒」→「紅燒肉」）。沒有淘汰的才列
export async function suggestDishNames(query: string, limit = 5): Promise<string[]> {
  const q = query.trim();
  if (q === '') return [];
  // % 與 _ 是 like 的萬用字元，輸入的文字照字面比對
  const pattern = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const { data, error } = await supabase()
    .from('dishes')
    .select('name')
    .eq('deprecated', false)
    .ilike('name', pattern)
    .limit(30);
  if (error) throw error;
  return [...new Set(data.map((d) => d.name))]
    .sort((a, b) => a.length - b.length || a.localeCompare(b, 'zh-Hant-TW'))
    .slice(0, limit);
}
