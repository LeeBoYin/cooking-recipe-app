// 一筆紀錄頁要的「其餘資料」，由資料庫的 cook_page_extras 一次回傳：
// 來源（含參考連結）、用了與用在、版本歷程、接著誰做（菜名與作者名字）、作者名字、我有沒有想做、我有沒有做過同一道菜。
// 可見範圍全部由資料庫判斷（和各自讀的查詢一樣）；這裡只把回傳轉成畫面用的形狀。
import { supabase } from './supabase.ts';
import { toCookError, type CookSourceWithAncestor, type CookUse, type VersionHistoryEntry } from './cooks.ts';
import { toMyCooked, type CookMyCooked, type RawMyCooked } from './myCooked.ts';
import { toMyWish, type CookMyWish, type RawMyWish } from './wishes.ts';

// 接著、收下的來源。visible：看得到那一筆紀錄與作者的名字才有菜名與作者；看不到只顯示「一位朋友」
export interface CookOriginInfo {
  kind: 'continue' | 'adopt';
  sourceCookId: string;
  visible: boolean;
  title: string | null;
  authorName: string | null;
}

export interface CookExtras {
  authorId: string | null;
  authorName: string | null;
  versionId: string | null;
  sources: CookSourceWithAncestor[];
  origin: CookOriginInfo | null;
  uses: CookUse[];
  history: VersionHistoryEntry[];
  myWish: CookMyWish | null;
  myCooked: CookMyCooked | null;
}

interface RawOrigin {
  kind: string;
  source_cook_id: string;
  visible: boolean;
  title: string | null;
  author_name: string | null;
}

export interface RawCookExtras {
  author_id: string | null;
  author_name: string | null;
  version_id: string | null;
  sources: CookSourceWithAncestor[] | null;
  origin: RawOrigin | null;
  uses: CookUse[] | null;
  history: VersionHistoryEntry[] | null;
  my_wish: RawMyWish | null;
  my_cooked: RawMyCooked | null;
}

// 看不到那一筆紀錄（或不存在）資料庫回 null
export function toCookExtras(raw: RawCookExtras | null | undefined): CookExtras | null {
  if (!raw) return null;
  const o = raw.origin;
  return {
    authorId: raw.author_id ?? null,
    authorName: raw.author_name ?? null,
    versionId: raw.version_id ?? null,
    sources: raw.sources ?? [],
    origin: o
      ? {
          kind: o.kind === 'adopt' ? 'adopt' : 'continue',
          sourceCookId: o.source_cook_id,
          // 名字空白當作看不到，和原本各自讀時一樣
          visible: !!o.visible && !!o.author_name,
          title: o.title ?? null,
          authorName: o.author_name ?? null,
        }
      : null,
    uses: raw.uses ?? [],
    history: raw.history ?? [],
    myWish: toMyWish(raw.my_wish),
    myCooked: toMyCooked(raw.my_cooked),
  };
}

export async function getCookExtras(cookId: string): Promise<CookExtras | null> {
  const { data, error } = await supabase().rpc('cook_page_extras', { p_cook_id: cookId });
  if (error) throw toCookError(error);
  return toCookExtras(data as unknown as RawCookExtras | null);
}
