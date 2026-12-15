// 朋友的紀錄對得到我做過同一道菜（02 C〈紀錄上的「你也做過這道」〉）。只有自己看得到，判斷全在資料庫。
import { supabase } from './supabase.ts';
import { toCookError } from './cooks.ts';

// relation：same_dish 同一道菜或同一個網址、from_this 我接著這筆做、from_mine 這筆接著我的做
// last：最近的一筆（紀錄，或只標成做過了的想做）；multiple 只告訴有沒有不只一筆，不給次數
export interface CookMyCooked {
  relation: 'same_dish' | 'from_this' | 'from_mine';
  lastKind: 'cook' | 'wish';
  lastId: string;
  lastOn: string;
  multiple: boolean;
}

export interface RawMyCooked {
  relation: string;
  last_kind: string;
  last_id: string;
  last_on: string;
  multiple: boolean;
}

export function toMyCooked(r: RawMyCooked | null | undefined): CookMyCooked | null {
  if (!r) return null;
  return {
    relation: r.relation === 'from_mine' ? 'from_mine' : r.relation === 'from_this' ? 'from_this' : 'same_dish',
    lastKind: r.last_kind === 'wish' ? 'wish' : 'cook',
    lastId: r.last_id,
    lastOn: r.last_on,
    multiple: r.multiple,
  };
}

// 動態卡片只在「同一道菜」時提醒：接著做的關係是自己剛做的事，或標題已經寫了（02 C）
export function showsCookedHint(m: CookMyCooked | null): m is CookMyCooked {
  return m?.relation === 'same_dish';
}

// 朋友的一筆紀錄頁：我有沒有做過（看不到、自己的紀錄都是 null）
export async function getCookMyCooked(cookId: string): Promise<CookMyCooked | null> {
  const { data, error } = await supabase().rpc('cook_my_cooked', { p_cook_id: cookId });
  if (error) throw toCookError(error);
  return toMyCooked(data[0]);
}

export interface MyCookedEntry {
  kind: 'cook' | 'wish';
  id: string;
  title: string;
  on: string;
  thumbPath: string | null;
}

export interface MyCookedCursor {
  on: string;
  id: string;
}

export interface MyCookedPage {
  items: MyCookedEntry[];
  next: MyCookedCursor | null;
}

const PAGE = 20;

// 「你也做過這道」面板：做過同一道的每一筆，新的在前
export async function listMyCooked(cookId: string, cursor?: MyCookedCursor | null): Promise<MyCookedPage> {
  const { data, error } = await supabase().rpc('cook_my_cooked_list', {
    p_cook_id: cookId,
    p_before_on: cursor?.on,
    p_before_id: cursor?.id,
    p_limit: PAGE,
  });
  if (error) throw toCookError(error);
  const items: MyCookedEntry[] = data.map((r) => ({
    kind: r.entry_kind === 'wish' ? 'wish' : 'cook',
    id: r.entry_id,
    title: r.title,
    on: r.on_date,
    thumbPath: r.thumb_path ?? null,
  }));
  const last = items[items.length - 1];
  const more = data[0]?.has_more === true && last;
  return { items, next: more ? { on: last.on, id: last.id } : null };
}
