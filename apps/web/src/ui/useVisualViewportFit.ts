import { useEffect, useState, type RefObject } from 'react';

// iPhone 的鍵盤出現時，版面高度（dvh）不會變，輸入框會被擋住。改成讓畫面（對話頁、整理面板）永遠貼著 visualViewport 的可見範圍（17〈對話頁〉）。
// iOS 的 resize 與 scroll 事件不同時到，用事件更新會落後幾格、整頁上下跳，所以用 requestAnimationFrame 每一格直接讀、直接寫（不經過 React）。
// 沒有 visualViewport 的瀏覽器、或沒有啟用時回傳 null，版面照原本的高度。
// 鍵盤上方還有一條輸入列（上一個／下一個／完成、自動填入），它不算在 visualViewport 裡，面板底下會露出頁面；
// 鍵盤開著時把面板多延伸這麼多，並用 --kb-acc 讓內容避開。
const KEYBOARD_BAR = 56;
const KEYBOARD_MIN = 120; // 可見範圍比版面矮超過這麼多，才當作鍵盤開著

export function useVisualViewportFit(root: RefObject<HTMLDivElement | null>, enabled = true): number | null {
  const [height, setHeight] = useState<number | null>(() => (typeof window === 'undefined' || !window.visualViewport ? null : Math.round(window.visualViewport.height)));
  useEffect(() => {
    const v = window.visualViewport;
    if (!v || !enabled) return;
    let frame = 0;
    let lastH = -1;
    let lastTop = Number.NaN;
    const tick = () => {
      const el = root.current;
      const h = Math.round(v.height);
      const top = Math.round(v.offsetTop);
      if (el && (h !== lastH || top !== lastTop)) {
        const keyboardOpen = window.innerHeight - h > KEYBOARD_MIN;
        el.style.height = `${h + (keyboardOpen ? KEYBOARD_BAR : 0)}px`;
        el.style.setProperty('--kb-acc', keyboardOpen ? `${KEYBOARD_BAR}px` : '0px');
        el.style.setProperty('--kb-safe', keyboardOpen ? '0' : '1'); // 鍵盤開著時，底部橫條的安全區域被鍵盤蓋住，不再留
        el.style.top = `${top}px`;
        if (h !== lastH) setHeight(h);
        lastH = h;
        lastTop = top;
      }
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [root, enabled]);
  return enabled ? height : null;
}
