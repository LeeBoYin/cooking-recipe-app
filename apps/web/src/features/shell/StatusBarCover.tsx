import type { Ref } from 'react';

// 狀態列（瀏海）那一段固定是底色，頂端列收起時內容不會透出來。
// 至少 6px：加到主畫面的 iPhone，網頁從狀態列下面開始，安全區域是 0；畫面最上方沒有固定元素時，
// 全螢幕的浮層（例：照片放大）拿掉之後，狀態列會一直透出底下的內容。
export function StatusBarCover({ ref }: { ref?: Ref<HTMLDivElement> }) {
  return <div ref={ref} aria-hidden className="pointer-events-none fixed inset-x-0 top-0 z-20 h-[max(env(safe-area-inset-top),6px)] bg-bg" />;
}
