// 料理足跡要的資料：自己全部已發佈紀錄的幾個欄位，和這些紀錄的照片。只讀，權限由 RLS 判斷。
import { currentUserId } from './account.ts';
import { supabase } from './supabase.ts';

export interface FootprintCookRow {
  id: string;
  version_id: string;
  title: string;
  cooked_on: string;
  published_at: string | null;
  visibility: string;
}

const PAGE = 1000;

// 全部都要（第一筆的日期、每道菜做過哪幾次），超過一次讀得回來的上限就分批
export async function listMyPublishedCookRows(): Promise<FootprintCookRow[]> {
  const userId = await currentUserId();
  const out: FootprintCookRow[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase()
      .from('cooks')
      .select('id, version_id, title, cooked_on, published_at, visibility')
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

export interface FootprintPhotoRow {
  id: string;
  owner_id: string;
  sort_order: number;
  thumb_path: string;
  feed_path: string;
  storage_path: string;
  width: number;
  height: number;
}

// 一筆紀錄最多 10 張，一批 100 筆不會超過一次讀得回來的上限
const COOKS_PER_BATCH = 100;

// 這些紀錄的全部照片（照 photos 的 (owner_type, owner_id) 索引讀，不掃別人的照片）
export async function listCookPhotoRows(cookIds: string[]): Promise<FootprintPhotoRow[]> {
  const batches: string[][] = [];
  for (let i = 0; i < cookIds.length; i += COOKS_PER_BATCH) batches.push(cookIds.slice(i, i + COOKS_PER_BATCH));
  const results = await Promise.all(
    batches.map(async (ids) => {
      const { data, error } = await supabase()
        .from('photos')
        .select('id, owner_id, sort_order, thumb_path, feed_path, storage_path, width, height')
        .eq('owner_type', 'cook')
        .in('owner_id', ids);
      if (error) throw error;
      return data as FootprintPhotoRow[];
    }),
  );
  return results.flat();
}
