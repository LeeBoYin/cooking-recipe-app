import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation } from 'react-router';
import { Icon } from '../features/shell/Icon.tsx';
import { t } from '../i18n/index.ts';
import { PinchZoomImage } from './PinchZoomImage.tsx';
import { refreshStatusBar } from './statusBar.ts';
import { classifySwipe, dragStyle, shouldDismiss, type Direction, type DragStyle, type Sample } from './swipeDismiss.ts';
import { useBackLayer } from './useBackLayer.ts';
import { useContainTouchScroll } from './useContainTouchScroll.ts';

const ANIM_MS = 200; // 下滑關閉與彈回
const REST: DragStyle = { x: 0, y: 0, scale: 1, fade: 1 };
const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// 大頭貼放大檢視：深色全螢幕、圓形，可以兩指放大。點背景、✕、Escape、往下滑、Android 的返回關；換頁時直接關。
// 深淺色都用同一個深色背景。只有 ✕ 能聚焦；打開時焦點移到它，關掉後還給原本的元素。
export function AvatarViewer({ src, label, onClose }: { src: string; label: string; onClose: () => void }) {
  const root = useRef<HTMLDivElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const backdrop = useRef<HTMLDivElement>(null);
  const photo = useRef<HTMLDivElement>(null);
  // 這一輪手勢拖曳過或出現過兩指：放開時瀏覽器可能補送的點擊不能關掉畫面
  const swiped = useRef(false);
  // 下滑關閉的動畫進行中：不再接手勢，也不重複呼叫 onClose
  const leaving = useRef(false);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  // 要在焦點移走之前記下來
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  useContainTouchScroll(root);

  const requestClose = () => {
    if (!leaving.current) closeRef.current();
  };
  useBackLayer('overlay', requestClose);

  // 下滑關閉：直接改 style，不經過 React
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const pointers = new Set<number>();
    let drag: { id: number; x: number; y: number; direction: Direction; samples: Sample[] } | null = null;
    let timer: number | undefined;

    const place = ({ x, y, scale, fade }: DragStyle, animate: boolean, photoOpacity = 1) => {
      const transition = animate ? `transform ${ANIM_MS}ms ease-out, opacity ${ANIM_MS}ms ease-out` : 'none';
      for (const node of [photo.current, backdrop.current, close.current]) if (node) node.style.transition = transition;
      if (photo.current) {
        photo.current.style.transform = x === 0 && y === 0 && scale === 1 ? '' : `translate(${x}px, ${y}px) scale(${scale})`;
        photo.current.style.opacity = String(photoOpacity);
      }
      if (backdrop.current) backdrop.current.style.opacity = String(fade);
      if (close.current) close.current.style.opacity = String(fade);
    };

    // 要在捕捉階段：第二指放上來時，照片得先歸位，PinchZoomImage 才量得到正確的起點
    const onDown = (e: PointerEvent) => {
      if (leaving.current) return;
      if (e.isPrimary) {
        pointers.clear();
        swiped.current = false;
      }
      if (e.pointerType === 'mouse') return;
      pointers.add(e.pointerId);
      if (pointers.size > 1) {
        swiped.current = true;
        drag = null;
        place(REST, false);
      } else if (!close.current?.contains(e.target as Node)) {
        drag = { id: e.pointerId, x: e.clientX, y: e.clientY, direction: 'wait', samples: [{ t: e.timeStamp, y: e.clientY }] };
      }
    };
    const onMove = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return;
      const dx = e.clientX - drag.x;
      const dy = e.clientY - drag.y;
      if (drag.direction === 'wait') {
        drag.direction = classifySwipe(dx, dy);
        if (drag.direction !== 'wait') swiped.current = true;
      }
      if (drag.direction !== 'down' && drag.direction !== 'up') return;
      drag.samples.push({ t: e.timeStamp, y: e.clientY });
      if (drag.samples.length > 6) drag.samples.shift();
      place(dragStyle(drag.direction, dx, dy), false);
    };
    const onEnd = (e: PointerEvent) => {
      pointers.delete(e.pointerId);
      if (!drag || e.pointerId !== drag.id) return;
      const { direction, x, y, samples } = drag;
      drag = null;
      if (direction !== 'down' && direction !== 'up') return;
      const animate = !reduced();
      const dy = e.clientY - y;
      samples.push({ t: e.timeStamp, y: e.clientY });
      if (e.type === 'pointercancel' || direction === 'up' || !shouldDismiss(dy, samples.slice(-6))) {
        place(REST, animate);
        return;
      }
      leaving.current = true;
      if (!animate) {
        closeRef.current();
        return;
      }
      const from = dragStyle(direction, e.clientX - x, dy);
      place({ ...from, y: from.y + window.innerHeight / 3, fade: 0 }, true, 0);
      timer = window.setTimeout(() => closeRef.current(), ANIM_MS);
    };

    el.addEventListener('pointerdown', onDown, true);
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onEnd);
    el.addEventListener('pointercancel', onEnd);
    return () => {
      window.clearTimeout(timer);
      el.removeEventListener('pointerdown', onDown, true);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onEnd);
      el.removeEventListener('pointercancel', onEnd);
    };
  }, []);

  useEffect(() => {
    close.current?.focus();
    if (!reduced()) {
      root.current?.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: 150, easing: 'ease-out' });
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !leaving.current) closeRef.current();
      if (e.key === 'Tab') {
        e.preventDefault();
        close.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      opener?.focus({ preventScroll: true });
      refreshStatusBar();
    };
  }, [opener]);

  const { key: locationKey } = useLocation();
  const firstLocation = useRef(locationKey);
  useEffect(() => {
    if (locationKey !== firstLocation.current) closeRef.current();
  }, [locationKey]);

  return createPortal(
    <div
      ref={root}
      role="dialog"
      aria-modal="true"
      aria-label={label}
      onClick={() => {
        if (!swiped.current) requestClose();
      }}
      className="fixed inset-0 z-50 flex touch-none select-none items-center justify-center"
    >
      {/* 背景和照片分兩層，下滑時各自變淡 */}
      <div ref={backdrop} aria-hidden="true" className="absolute inset-0 bg-[#000]/90" />
      <div ref={photo} className="relative flex">
        <PinchZoomImage
          src={src}
          alt={label}
          draggable={false}
          onClick={(e) => e.stopPropagation()}
          className="size-[min(320px,100vw-48px,100dvh-160px)] rounded-full object-cover"
        />
      </div>
      <button
        ref={close}
        type="button"
        aria-label={t('common.close')}
        onClick={(e) => {
          e.stopPropagation();
          requestClose();
        }}
        className="absolute top-[calc(env(safe-area-inset-top)+8px)] right-[calc(env(safe-area-inset-right)+8px)] grid size-11 place-items-center rounded-full border-0 bg-transparent p-0 text-white"
      >
        <Icon name="close" size={24} />
      </button>
    </div>,
    document.body,
  );
}
