import { useEffect, useRef, useState, type ImgHTMLAttributes } from 'react';
import { createPortal } from 'react-dom';
import { backdropOpacity, pinchTransform, transformCss, type Box, type Pt } from './pinchZoom.ts';

const RETURN_MS = 250;

type Active = { box: Box; fit: string; radius: string };

// 照片兩指放大（類似 Instagram）：兩指捏下去時，照片的複本用 portal 浮到最上層（不被卡片的 overflow 切掉），
// 跟著兩指的中心與距離放大、移動，背景漸暗；放開後約 250ms ease-out 縮回原位（減少動態時直接回去）。
// 只有兩指時才接手：一指照樣左右滑與上下捲。
// 用 pointer events 追蹤手指；另外只在這張照片上掛一個 touchmove，兩指時 preventDefault，
// 不讓瀏覽器把兩指當成捲動而送出 pointercancel（只影響這張照片，不影響整頁捲動）。
export function PinchZoomImage(props: ImgHTMLAttributes<HTMLImageElement>) {
  const imgRef = useRef<HTMLImageElement>(null);
  const cloneRef = useRef<HTMLImageElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const pointers = useRef(new Map<number, Pt>());
  const startPts = useRef<[Pt, Pt] | null>(null);
  const boxRef = useRef<Box | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const [active, setActive] = useState<Active | null>(null);

  useEffect(() => {
    const el = imgRef.current;
    if (!el) return;
    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length >= 2 && e.cancelable) e.preventDefault();
    };
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    return () => {
      el.removeEventListener('touchmove', onTouchMove);
      window.clearTimeout(timer.current);
    };
  }, []);

  const apply = () => {
    const box = boxRef.current;
    const start = startPts.current;
    const clone = cloneRef.current;
    const backdrop = backdropRef.current;
    if (!box || !start || !clone || !backdrop) return;
    const [a, b] = [...pointers.current.values()];
    if (!a || !b) return;
    const t = pinchTransform(box, start, [a, b]);
    clone.style.transform = transformCss(t);
    backdrop.style.opacity = String(backdropOpacity(t.scale));
  };

  const finish = () => {
    if (!startPts.current) return;
    startPts.current = null;
    const clone = cloneRef.current;
    const backdrop = backdropRef.current;
    const done = () => {
      if (imgRef.current) imgRef.current.style.visibility = '';
      setActive(null);
    };
    if (!clone || !backdrop || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      done();
      return;
    }
    clone.style.transition = `transform ${RETURN_MS}ms ease-out`;
    backdrop.style.transition = `opacity ${RETURN_MS}ms ease-out`;
    clone.style.transform = 'translate(0px, 0px) scale(1)';
    backdrop.style.opacity = '0';
    timer.current = window.setTimeout(done, RETURN_MS + 20);
  };

  const { onPointerDown, onPointerMove, onPointerUp, onPointerCancel, ...rest } = props;

  return (
    <>
      <img
        ref={imgRef}
        {...rest}
        onPointerDown={(e) => {
          onPointerDown?.(e);
          if (e.pointerType !== 'touch') return;
          pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
          if (pointers.current.size === 2 && !startPts.current && imgRef.current) {
            window.clearTimeout(timer.current);
            const [a, b] = [...pointers.current.values()] as [Pt, Pt];
            const r = imgRef.current.getBoundingClientRect();
            boxRef.current = { left: r.left, top: r.top, width: r.width, height: r.height };
            startPts.current = [a, b];
            imgRef.current.style.visibility = 'hidden';
            const style = getComputedStyle(imgRef.current);
            setActive({ box: boxRef.current, fit: style.objectFit, radius: style.borderRadius });
          }
        }}
        onPointerMove={(e) => {
          onPointerMove?.(e);
          if (!pointers.current.has(e.pointerId)) return;
          pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
          if (startPts.current) apply();
        }}
        onPointerUp={(e) => {
          onPointerUp?.(e);
          pointers.current.delete(e.pointerId);
          finish();
        }}
        onPointerCancel={(e) => {
          onPointerCancel?.(e);
          pointers.current.delete(e.pointerId);
          finish();
        }}
      />
      {active &&
        createPortal(
          <div className="pointer-events-none fixed inset-0 z-[100]" aria-hidden>
            <div ref={backdropRef} className="absolute inset-0 bg-[#000]" style={{ opacity: 0 }} />
            <img
              ref={cloneRef}
              src={props.src}
              alt=""
              draggable={false}
              className="absolute"
              style={{
                left: active.box.left,
                top: active.box.top,
                width: active.box.width,
                height: active.box.height,
                objectFit: active.fit as 'cover' | 'contain',
                borderRadius: active.radius,
                willChange: 'transform',
              }}
            />
          </div>,
          document.body,
        )}
    </>
  );
}
