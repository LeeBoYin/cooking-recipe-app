// 來回切換頁面時圖片會閃一下：換頁回來圖片元件重新建立，loading="lazy" 與非同步解碼讓已經載入過的圖
// 也先空白一格。載入過的網址記下來，之後同一個網址改成立刻載入、同步解碼，第一格就有圖。只在這次開啟 App 期間有效。
const seen = new Set<string>();

export function markImageSeen(src: string | undefined): void {
  if (src) seen.add(src);
}

export function isImageSeen(src: string | undefined): boolean {
  return !!src && seen.has(src);
}

// lazy=false：第一次載入也立刻載入（一進畫面就要看到的圖）
export function seenImageAttrs(
  src: string | undefined,
  lazy = true,
): { loading: 'lazy' | 'eager'; decoding: 'async' | 'sync' } {
  return src && seen.has(src) ? { loading: 'eager', decoding: 'sync' } : { loading: lazy ? 'lazy' : 'eager', decoding: 'async' };
}
