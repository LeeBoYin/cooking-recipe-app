import { useEffect, useState, type RefObject } from 'react';

// 元素進場與描線的漸進增強：原生支援 animation-timeline: view() 時交給 CSS；
// 不支援時（例如 iOS 18 以下 Safari）以輕量 IntersectionObserver 觸發淡入與描線。
export function useScrollRevealFallback(containerRef: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const root = containerRef.current;
    if (!root) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    if (typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('animation-timeline: view()')) {
      return;
    }
    if (typeof IntersectionObserver === 'undefined') return;

    root.setAttribute('data-reveal-js', 'true');
    const targets = Array.from(root.querySelectorAll<HTMLElement>('[data-reveal]'));
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.setAttribute('data-revealed', 'true');
            observer.unobserve(entry.target);
          }
        }
      },
      { rootMargin: '0px 0px -10% 0px', threshold: 0.12 },
    );
    for (const el of targets) observer.observe(el);
    return () => {
      observer.disconnect();
      root.removeAttribute('data-reveal-js');
    };
  }, [containerRef]);
}

// 偵測目前閱讀到哪一個章節（[data-chapter]），供左側小圓點進度指示使用。
// 滑到最頂鎖定第 0 顆、滑到最底鎖定最後一顆，中間取最接近閱讀視線中上段（42%）的章節。
export function useActiveChapter(containerRef: RefObject<HTMLElement | null>, chapterCount: number): number {
  const [active, setActive] = useState(0);

  useEffect(() => {
    const root = containerRef.current;
    if (!root || chapterCount <= 0) return;

    let raf = 0;
    const compute = () => {
      raf = 0;
      const chapters = Array.from(root.querySelectorAll<HTMLElement>('[data-chapter]'));
      if (chapters.length === 0) return;

      const doc = document.documentElement;
      if (window.scrollY <= 24) {
        setActive(0);
        return;
      }
      if (window.scrollY + window.innerHeight >= doc.scrollHeight - 24) {
        setActive(chapters.length - 1);
        return;
      }

      const focusY = window.innerHeight * 0.42;
      let best = 0;
      let bestDist = Infinity;
      for (const [i, ch] of chapters.entries()) {
        const rect = ch.getBoundingClientRect();
        const mid = rect.top + rect.height / 2;
        const dist = Math.abs(mid - focusY);
        if (dist < bestDist) {
          bestDist = dist;
          best = i;
        }
      }
      setActive(best);
    };

    const onScroll = () => {
      if (!raf) raf = window.requestAnimationFrame(compute);
    };

    compute();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });
    return () => {
      if (raf) window.cancelAnimationFrame(raf);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, [containerRef, chapterCount]);

  return active;
}
