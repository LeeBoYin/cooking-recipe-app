import { useLayoutEffect, useRef, type CSSProperties } from 'react';

// 把一個用程式畫好的 canvas 放進畫面。canvas 本身的尺寸是畫的解析度，畫面上的大小由 style 決定
export function CanvasSlot({ canvas, className = '', style }: { canvas: HTMLCanvasElement | null; className?: string; style?: CSSProperties }) {
  const host = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = host.current;
    if (!el || !canvas) return;
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.display = 'block';
    el.replaceChildren(canvas);
    return () => {
      if (canvas.parentNode === el) el.removeChild(canvas);
    };
  }, [canvas]);
  return <div ref={host} aria-hidden="true" className={className} style={style} />;
}
