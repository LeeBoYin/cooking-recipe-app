import { useEffect, type RefObject } from 'react';

// 手指在畫面上滑：只有「往那個方向還能捲」的區塊（訊息區、變高的輸入框、左右捲的濾鏡列）和拉桿才放行，其餘一律擋下，
// 不讓滑動傳到整個網頁。
// 底部面板是 position: fixed、又追著 visualViewport，網頁一被拉動，iOS 的橡皮筋與 visual viewport 位移就讓整頁看起來反向移動。
// 打開時 html、body 也關掉 overscroll，離開時還原。
const scrolls = (overflow: string) => overflow === 'auto' || overflow === 'scroll';

export function useContainTouchScroll(root: RefObject<HTMLDivElement | null>, enabled = true) {
  useEffect(() => {
    const el = root.current;
    if (!el || !enabled) return;
    const html = document.documentElement;
    const prev = [html.style.overscrollBehavior, document.body.style.overscrollBehavior] as const;
    html.style.overscrollBehavior = 'none';
    document.body.style.overscrollBehavior = 'none';
    let startX = 0;
    let startY = 0;
    const onStart = (e: TouchEvent) => {
      startX = e.touches[0]?.clientX ?? 0;
      startY = e.touches[0]?.clientY ?? 0;
    };
    const onMove = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      // 拉桿要靠這個 touchmove 的預設行為才拖得動
      if (e.target instanceof HTMLInputElement && e.target.type === 'range') return;
      const dx = (e.touches[0]?.clientX ?? 0) - startX;
      const dy = (e.touches[0]?.clientY ?? 0) - startY; // >0：手指往下，內容要往上捲（看更早的）
      const sideways = Math.abs(dx) > Math.abs(dy);
      for (let n = e.target as HTMLElement | null; n && n !== el.parentElement; n = n.parentElement) {
        // 上下還捲得動就放行；斜著滑、橫向略多一點也一樣，面板才不會整個捲不動
        const tall = n.scrollHeight > n.clientHeight + 1;
        const wide = sideways && n.scrollWidth > n.clientWidth + 1;
        if (!tall && !wide) continue;
        const style = getComputedStyle(n);
        if (tall && scrolls(style.overflowY) && (dy > 0 ? n.scrollTop > 0 : n.scrollTop + n.clientHeight < n.scrollHeight - 1)) return;
        // 左右滑：另外看這一層左右還捲不捲得動
        if (wide && scrolls(style.overflowX) && (dx > 0 ? n.scrollLeft > 0 : n.scrollLeft + n.clientWidth < n.scrollWidth - 1)) return;
      }
      if (e.cancelable) e.preventDefault();
    };
    el.addEventListener('touchstart', onStart, { passive: true });
    el.addEventListener('touchmove', onMove, { passive: false });
    return () => {
      el.removeEventListener('touchstart', onStart);
      el.removeEventListener('touchmove', onMove);
      html.style.overscrollBehavior = prev[0];
      document.body.style.overscrollBehavior = prev[1];
    };
  }, [root, enabled]);
}
