import { useEffect, type RefObject } from 'react';

// 手指在畫面上滑：只有「往那個方向還能捲」的區塊（訊息區、變高的輸入框）才放行，其餘一律擋下，不讓滑動傳到整個網頁。
// 對話頁是 position: fixed、又每一格追著 visualViewport，網頁一被拉動，iOS 的橡皮筋與 visual viewport 位移就讓整頁看起來反向移動。
// 打開時 html、body 也關掉 overscroll，離開時還原。
export function useContainTouchScroll(root: RefObject<HTMLDivElement | null>, enabled = true) {
  useEffect(() => {
    const el = root.current;
    if (!el || !enabled) return;
    const html = document.documentElement;
    const prev = [html.style.overscrollBehavior, document.body.style.overscrollBehavior] as const;
    html.style.overscrollBehavior = 'none';
    document.body.style.overscrollBehavior = 'none';
    let startY = 0;
    const onStart = (e: TouchEvent) => {
      startY = e.touches[0]?.clientY ?? 0;
    };
    const onMove = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      const dy = (e.touches[0]?.clientY ?? 0) - startY; // >0：手指往下，內容要往上捲（看更早的）
      for (let n = e.target as HTMLElement | null; n && n !== el.parentElement; n = n.parentElement) {
        if (n.scrollHeight <= n.clientHeight + 1) continue;
        const oy = getComputedStyle(n).overflowY;
        if (oy !== 'auto' && oy !== 'scroll') continue;
        if (dy > 0 ? n.scrollTop > 0 : n.scrollTop + n.clientHeight < n.scrollHeight - 1) return; // 還捲得動：放行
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
