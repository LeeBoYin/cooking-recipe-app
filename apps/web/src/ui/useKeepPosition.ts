import { useLayoutEffect, type RefObject } from 'react';

// 清單就地換成新的內容時，使用者正在看的那一則留在原本的位置：上面的項目變高、變矮或被拿掉，就捲動同樣的距離補回來
// （iPhone 的 Safari 不一定會自己補）。清單裡每一項要有 data-keep（不重複的編號）。
// 用 ResizeObserver：它在排版之後、畫出來之前通知，補位看不出來，也不管是哪個元件改了高度。
export function useKeepPosition(ref: RefObject<HTMLElement | null>, active: boolean): void {
  useLayoutEffect(() => {
    const list = ref.current;
    if (!active || !list) return;
    type Spot = { id: string; top: number; bottom: number };
    const measure = (): Spot[] =>
      [...list.querySelectorAll<HTMLElement>('[data-keep]')].map((el) => {
        const { top, bottom } = el.getBoundingClientRect();
        return { id: el.dataset.keep!, top: top + window.scrollY, bottom: bottom + window.scrollY };
      });
    let before = measure();
    // 瀏覽器自己的補位先關掉，才不會補兩次
    list.style.overflowAnchor = 'none';
    const observer = new ResizeObserver(() => {
      const after = new Map(measure().map((s) => [s.id, s]));
      const y = window.scrollY;
      // 畫面上看得到的第一則；它被拿掉了就用下一則對齊
      const anchor = y > 0 ? before.find((s) => s.bottom > y && after.has(s.id)) : undefined;
      const moved = anchor ? after.get(anchor.id)!.top - anchor.top : 0;
      if (Math.abs(moved) >= 1) window.scrollBy({ top: moved, behavior: 'instant' });
      before = [...after.values()];
    });
    observer.observe(list);
    return () => {
      // 這次更新換掉的內容要到下一次排版才通知，等它過了再停
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          observer.disconnect();
          list.style.overflowAnchor = '';
        }),
      );
    };
  }, [ref, active]);
}
