// 料理足跡要的資料：自己全部已發佈紀錄的幾個欄位，和挑中那幾次的代表照。只讀，權限由 RLS 判斷。
import { currentUserId } from './account.ts';
import { supabase } from './supabase.ts';

export interface FootprintCookRow {
  id: string;
  version_id: string;
  title: string;
  cooked_on: string;
  published_at: string | null;
}

const PAGE = 1000;

// 全部都要（第一筆的日期、每道菜做過哪幾次），超過一次讀得回來的上限就分批
export async function listMyPublishedCookRows(): Promise<FootprintCookRow[]> {
  const userId = await currentUserId();
  const out: FootprintCookRow[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase()
      .from('cooks')
      .select('id, version_id, title, cooked_on, published_at')
      .eq('user_id', userId)
      .eq('status', 'published')
      .is('deleted_at', null)
      .order('id')
      .range(from, from + PAGE - 1);
    if (error) throw error;
    out.push(...(data as FootprintCookRow[]));
    if (data.length < PAGE) return out;
  }
}

export interface CoverPaths {
  thumb_path: string;
  feed_path: string;
}

// 每一次的代表照（第一張）
export async function listCookCovers(cookIds: string[]): Promise<Record<string, CoverPaths>> {
  if (cookIds.length === 0) return {};
  const { data, error } = await supabase()
    .from('photos')
    .select('owner_id, thumb_path, feed_path, sort_order')
    .eq('owner_type', 'cook')
    .in('owner_id', cookIds)
    .order('sort_order');
  if (error) throw error;
  const out: Record<string, CoverPaths> = {};
  for (const row of data) if (!(row.owner_id in out)) out[row.owner_id] = { thumb_path: row.thumb_path, feed_path: row.feed_path };
  return out;
}
