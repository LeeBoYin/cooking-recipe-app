// 介面文字與格式：文字都在 zh-TW.ts；key 打錯或漏了要代入的值，型別檢查會抓到。
import { zhTW } from './zh-TW.ts';

export const locale = 'zh-Hant-TW';

export type TextKey = keyof typeof zhTW;
type Params<S extends string> = S extends `${string}{${infer Name}}${infer Rest}` ? Name | Params<Rest> : never;
type Values<K extends TextKey> = Record<Params<(typeof zhTW)[K]>, string | number>;
type Args<K extends TextKey> = [Params<(typeof zhTW)[K]>] extends [never] ? [] : [values: Values<K>];
/** 不用代入任何值的 key：存進變數、當參數傳時用這個型別 */
export type PlainTextKey = { [K in TextKey]: Args<K> extends [] ? K : never }[TextKey];

export function t<K extends TextKey>(key: K, ...args: Args<K>): string {
  const values: Record<string, string | number> = args[0] ?? {};
  return zhTW[key].replace(/\{(\w+)\}/g, (placeholder, name: string) => String(values[name] ?? placeholder));
}

/** key 由資料組成、不一定有對應文字時（例如後台的新代碼）：沒有就用 fallback */
export function tOr(key: string, fallback: string): string {
  return Object.hasOwn(zhTW, key) ? zhTW[key as TextKey] : fallback;
}

export function formatDate(value: string | number | Date, options?: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat(locale, options).format(new Date(value));
}

export function formatNumber(value: number, options?: Intl.NumberFormatOptions): string {
  return new Intl.NumberFormat(locale, options).format(value);
}
