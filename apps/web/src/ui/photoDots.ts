// 照片圓點的位置換算（純函式）：每個圓點佔一格等寬的格子，x 落在第幾格就是第幾張；超出兩端算頭尾那張
export function dotIndexFromX(x: number, left: number, width: number, count: number): number {
  if (count <= 0 || width <= 0) return 0;
  const i = Math.floor(((x - left) / width) * count);
  return Math.min(count - 1, Math.max(0, i));
}

// 立刻（不動畫）捲到第 index 張；scroll-snap 的輪播一張就是一個容器寬
export function scrollToPhoto(el: HTMLElement | null, index: number): void {
  if (!el) return;
  el.scrollTo({ left: index * el.clientWidth, behavior: 'instant' });
}
