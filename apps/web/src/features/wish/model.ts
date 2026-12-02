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
