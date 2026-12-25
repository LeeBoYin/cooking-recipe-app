// 介面文字與格式：啟動時就要的文字在 zh-TW.ts，內頁的在 zh-TW.inner.ts（inner.ts）、管理後台的在 zh-TW.admin.ts（打開後台才下載，見 admin.ts）、隱私權政策內文的在 zh-TW.privacy.ts（privacy.ts）；key 打錯或漏了要代入的值，型別檢查會抓到。
import { fillTemplate } from '@zhusha/core';
import type { zhTWAdmin } from './zh-TW.admin.ts';
import type { zhTWInner } from './zh-TW.inner.ts';
import type { zhTWPrivacy } from './zh-TW.privacy.ts';
import { zhTW } from './zh-TW.ts';

export const locale = 'zh-Hant-TW';

type Texts = typeof zhTW & typeof zhTWAdmin & typeof zhTWInner & typeof zhTWPrivacy;
const texts = { ...zhTW } as Texts;

/** 補上後來才下載的文字 */
export function addTexts(more: Partial<Texts>): void {
  Object.assign(texts, more);
}

export type TextKey = keyof Texts;
type Params<S extends string> = S extends `${string}{${infer Name}}${infer Rest}` ? Name | Params<Rest> : never;
type Values<K extends TextKey> = Record<Params<Texts[K]>, string | number>;
type Args<K extends TextKey> = [Params<Texts[K]>] extends [never] ? [] : [values: Values<K>];
/** 不用代入任何值的 key：存進變數、當參數傳時用這個型別 */
export type PlainTextKey = { [K in TextKey]: Args<K> extends [] ? K : never }[TextKey];

/** 代入的文字（名字、菜名）是英文或數字開頭、結尾時，和旁邊的中文之間補一個空格；數字的值照文字原本寫的（見 packages/core 的 fillTemplate） */
export function t<K extends TextKey>(key: K, ...args: Args<K>): string {
  // key 由資料組成時，舊版 App 可能遇到不認得的代號（例如新增的反應）：顯示空字串，不讓整頁出錯
  return fillTemplate(texts[key] ?? '', args[0] ?? {});
}

/** key 由資料組成、不一定有對應文字時（例如後台的新代碼）：沒有就用 fallback */
export function tOr(key: string, fallback: string): string {
  return Object.hasOwn(texts, key) ? texts[key as TextKey] : fallback;
}

/** 系統的日期格式數字和中文連在一起（「12 月 3 日」），這裡補上空格（「12 月 3 日」） */
export function formatDate(value: string | number | Date, options?: Intl.DateTimeFormatOptions): string {
  const text = new Intl.DateTimeFormat(locale, options).format(new Date(value));
  return text.replace(/(\d)(?=\p{Script=Han})/gu, '$1 ').replace(/(\p{Script=Han})(?=\d)/gu, '$1 ');
}

export function formatNumber(value: number, options?: Intl.NumberFormatOptions): string {
  return new Intl.NumberFormat(locale, options).format(value);
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** 兩個時間相差幾個日曆日（照使用者所在的時區，不是滿 24 小時）；value 比 now 晚就是負的 */
export function calendarDaysBetween(value: Date, now: Date): number {
  const day = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  return Math.round((day(now) - day(value)) / (24 * HOUR));
}

/** 發生某件事的時間點：剛剛、5 分鐘前、3 小時前、昨天、3 天前、12 月 3 日、2025 年 12 月 3 日 */
export function relativeTime(value: string | number | Date, now: Date = new Date()): string {
  const date = new Date(value);
  const diff = now.getTime() - date.getTime();
  if (diff < MINUTE) return t('time.justNow');
  if (diff < HOUR) return t('time.minutesAgo', { n: Math.floor(diff / MINUTE) });
  const days = calendarDaysBetween(date, now);
  if (days <= 0) return t('time.hoursAgo', { n: Math.floor(diff / HOUR) });
  if (days === 1) return t('time.yesterday');
  if (days < 7) return t('time.daysAgo', { n: days });
  const month = date.getMonth() + 1;
  const day = date.getDate();
  return date.getFullYear() === now.getFullYear()
    ? t('time.monthDay', { month, day })
    : t('time.yearMonthDay', { year: date.getFullYear(), month, day });
}
