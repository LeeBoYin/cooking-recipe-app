// 收進想做與分享進來的純邏輯；畫面與資料請求不放這裡，方便測試。
import { extractFirstUrl, parseLink } from '@zhusha/core';

export interface SharedParams {
  url?: string | null;
  text?: string | null;
  title?: string | null;
}

// 手機分享選單進來的網址：Android 的 App 有的放 url、有的放 text（整段話裡夾一個網址）、少數放 title。
// url 欄位優先；不是網址就從 text、title 抓第一個網址。都沒有回 null。
export function sharedUrl({ url, text, title }: SharedParams): string | null {
  const direct = url?.trim();
  if (direct && parseLink(direct).status !== 'invalid') return direct;
  for (const field of [url, text, title]) {
    const found = field ? extractFirstUrl(field) : null;
    if (found && parseLink(found).status !== 'invalid') return found;
  }
  return null;
}

// 貼上的整段話裡也可能夾著網址：抓得到網址就用網址，否則原樣交給後端判斷
export function pastedUrl(raw: string): string {
  const text = raw.trim();
  return extractFirstUrl(text) ?? text;
}

// 網址欄位裡已經有完整的網址（http/https 開頭）時才自動抓連結卡；還在打字、只打了網域都不抓
export function autoAttachUrl(raw: string): string | null {
  return extractFirstUrl(raw.trim());
}

// ── 想做清單的篩選（只是畫面偏好，記在手機）──
export type WishFilter = 'all' | 'todo' | 'done';
const FILTER_KEY = 'wish-filter';

export function readWishFilter(): WishFilter {
  try {
    const v = localStorage.getItem(FILTER_KEY);
    return v === 'todo' || v === 'done' ? v : 'all';
  } catch {
    return 'all';
  }
}

export function writeWishFilter(filter: WishFilter): void {
  try {
    if (filter === 'all') localStorage.removeItem(FILTER_KEY);
    else localStorage.setItem(FILTER_KEY, filter);
  } catch {
    // 讀寫不到瀏覽器儲存空間時，這次還是照選的顯示
  }
}

// 做過了 = 做出來的那筆紀錄還在（被刪掉的不算），或先標成做過了（還沒寫）
export function isWishDone(w: { cooked: unknown; done_at?: string | null }): boolean {
  return w.cooked !== null || Boolean(w.done_at);
}

// 順序不變（新收進來的在前），只是濾掉
export function filterWishes<T extends { cooked: unknown; done_at?: string | null }>(wishes: T[], filter: WishFilter): T[] {
  if (filter === 'all') return wishes;
  return wishes.filter((w) => (filter === 'done') === isWishDone(w));
}

// 「收進來」的日期：今年只寫月/日，往年寫年/月/日（只寫日期，不寫相對時間）
export function wishDateParts(date: Date, now = new Date()): { year?: number; month: number; day: number } {
  const month = date.getMonth() + 1;
  const day = date.getDate();
  return date.getFullYear() === now.getFullYear() ? { month, day } : { year: date.getFullYear(), month, day };
}

// 清單的數量（02 C〈清單〉）：還沒做、做過了，做過了的定義和篩選相同
export function collectionCounts(wishes: { cooked: unknown; done_at?: string | null }[]): { open: number; done: number } {
  const done = wishes.filter(isWishDone).length;
  return { open: wishes.length - done, done };
}

// 數量那一行：是 0 的那一項不寫；都沒有就是空的清單（「還沒有想做」）
export function collectionCountParts({ open, done }: { open: number; done: number }): ('open' | 'done')[] {
  return [...(open > 0 ? ['open' as const] : []), ...(done > 0 ? ['done' as const] : [])];
}

// 封面：前 4 則拼成 2×2；不到 4 則時第一則填滿；空的清單沒有
export function collectionCovers<T>(wishes: T[]): T[] {
  return wishes.length >= 4 ? wishes.slice(0, 4) : wishes.slice(0, 1);
}

// 清單裡的想做：照想做頁的順序（新收進來的在前），只留在這個清單的
export function wishesInCollection<T extends { id: string }>(
  wishes: T[],
  items: { collectionId: string; wishId: string }[],
  collectionId: string,
): T[] {
  const ids = new Set(items.filter((i) => i.collectionId === collectionId).map((i) => i.wishId));
  return wishes.filter((w) => ids.has(w.id));
}
