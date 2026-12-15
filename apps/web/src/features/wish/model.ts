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

// ── 想做清單分成「還沒做」與「做過了」兩段 ──
type DoneFields = { cooked: { cooked_on?: string } | null; done_at?: string | null };

// 做過了 = 做出來的那筆紀錄還在（被刪掉的不算），或先標成做過了（還沒寫）
export function isWishDone(w: { cooked: unknown; done_at?: string | null }): boolean {
  return w.cooked !== null || Boolean(w.done_at);
}

// 想做頁的「做過了」先露幾筆，更多的進「做過了」頁看
export const DONE_PREVIEW = 3;

// 做過的時間：有紀錄用紀錄的日期（當天），只標成做過了的用標記的時間
function doneTime(w: DoneFields): number {
  const on = w.cooked?.cooked_on;
  if (on) {
    const [y, m, d] = on.split('-').map(Number);
    return new Date(y ?? 0, (m ?? 1) - 1, d ?? 1).getTime();
  }
  return w.done_at ? Date.parse(w.done_at) : 0;
}

// 還沒做：照原本的順序（新收進來的在前）；做過了：照做過的時間，新的在前，同一時間照原本的順序
export function splitWishes<T extends DoneFields>(wishes: T[]): { todo: T[]; done: T[] } {
  const todo = wishes.filter((w) => !isWishDone(w));
  const done = wishes.filter((w) => isWishDone(w)).sort((a, b) => doneTime(b) - doneTime(a));
  return { todo, done };
}

// 「收進來」的日期：今年只寫月/日，往年寫年/月/日（只寫日期，不寫相對時間）
export function wishDateParts(date: Date, now = new Date()): { year?: number; month: number; day: number } {
  const month = date.getMonth() + 1;
  const day = date.getDate();
  return date.getFullYear() === now.getFullYear() ? { month, day } : { year: date.getFullYear(), month, day };
}

// 封面：先放還沒做的，不夠 4 則才補做過的；各自照最近加入清單的順序，同時加進來的照原本的順序
// （和 my_wish_collections 一樣）
export function collectionCovers<T extends { id: string; cooked: unknown; done_at?: string | null }>(
  wishes: T[],
  items: { collectionId: string; wishId: string; addedAt: string }[],
  collectionId: string,
): T[] {
  const added = new Map(items.filter((i) => i.collectionId === collectionId).map((i) => [i.wishId, Date.parse(i.addedAt)]));
  const recent = [...wishes].sort((a, b) => (added.get(b.id) ?? 0) - (added.get(a.id) ?? 0));
  return [...recent.filter((w) => !isWishDone(w)), ...recent.filter((w) => isWishDone(w))].slice(0, 4);
}

// 新增想做面板的清單勾選：收起時先露幾個
export const CHECKLIST_MAX = 3;

// 順序：這次新建的（新的在前）、打開面板時就勾好的、其他照原本的順序。勾選不會讓順序跳動。
// 收起時露 CHECKLIST_MAX 個（勾好的比這多就全露），新建的另外多一列；只藏得掉一個時直接全列
export function checklistRows<T extends { id: string }>(
  all: T[],
  { preselected, created, expanded }: { preselected: string[]; created: string[]; expanded: boolean },
): { rows: T[]; hasMore: boolean } {
  const rank = (c: T) => {
    const made = created.indexOf(c.id);
    if (made >= 0) return made - created.length;
    return preselected.includes(c.id) ? 0 : 1;
  };
  const ordered = [...all].sort((a, b) => rank(a) - rank(b));
  const limit = Math.max(CHECKLIST_MAX, preselected.length) + created.length;
  if (expanded || ordered.length <= limit + 1) return { rows: ordered, hasMore: false };
  return { rows: ordered.slice(0, limit), hasMore: true };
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
