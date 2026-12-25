import { useEffect } from 'react';

// 固定在畫面底部的東西（分頁列、動作列）各自登記自己占的高度，
// 取最大的設成 CSS 變數 --bottom-ui，更新提示（pwa/UpdatePrompt.tsx）靠它決定要放在哪裡。
// 用登記表而不是直接覆寫：換頁時先掛新的再卸舊的，也不會互相清掉。
const entries = new Map<symbol, number>();

function apply() {
  const root = document.documentElement;
  if (entries.size === 0) {
    root.style.removeProperty('--bottom-ui');
    return;
  }
  const max = Math.max(...entries.values());
  // 0 表示分頁列收起來了：和沒有任何東西一樣，提示回到離底部安全區域的位置
  if (max <= 0) root.style.removeProperty('--bottom-ui');
  else root.style.setProperty('--bottom-ui', `${max}px`);
}

export function useBottomUi(ref: { current: HTMLElement | null }, fixedHeight?: number) {
  useEffect(() => {
    const key = Symbol('bottom-ui');
    const set = (h: number) => {
      entries.set(key, h);
      apply();
    };
    const el = ref.current;
    let observer: ResizeObserver | undefined;
    if (fixedHeight !== undefined) {
      set(fixedHeight);
    } else if (el) {
      set(el.getBoundingClientRect().height);
      observer = new ResizeObserver(() => set(el.getBoundingClientRect().height));
      observer.observe(el);
    }
    return () => {
      observer?.disconnect();
      entries.delete(key);
      apply();
    };
  }, [ref, fixedHeight]);
}
