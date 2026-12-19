import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation } from 'react-router';
import { Icon } from '../features/shell/Icon.tsx';
import { t } from '../i18n/index.ts';
import { PinchZoomImage } from './PinchZoomImage.tsx';
import { refreshStatusBar } from './statusBar.ts';
import { useContainTouchScroll } from './useContainTouchScroll.ts';

// 大頭貼放大檢視：深色全螢幕、圓形，可以兩指放大。點背景、✕、Escape 關；換頁時直接關。
// 深淺色都用同一個深色背景。只有 ✕ 能聚焦；打開時焦點移到它，關掉後還給原本的元素。
export function AvatarViewer({ src, label, onClose }: { src: string; label: string; onClose: () => void }) {
  const root = useRef<HTMLDivElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  // 兩指操作結束時瀏覽器可能補送一次點擊：這一輪手勢出現過兩指就不關
  const pinched = useRef(false);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  // 要在焦點移走之前記下來
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  useContainTouchScroll(root);

  useEffect(() => {
    close.current?.focus();
    if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      root.current?.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: 150, easing: 'ease-out' });
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeRef.current();
      if (e.key === 'Tab') {
        e.preventDefault();
        close.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      opener?.focus();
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
      onTouchStart={(e) => {
        pinched.current = e.touches.length > 1;
      }}
      onClick={() => {
        if (!pinched.current) onClose();
      }}
      className="fixed inset-0 z-50 flex touch-none select-none items-center justify-center bg-[#000]/90"
    >
      <PinchZoomImage
        src={src}
        alt={label}
        draggable={false}
        onClick={(e) => e.stopPropagation()}
        className="size-[min(320px,100vw-48px,100dvh-160px)] rounded-full object-cover"
      />
      <button
        ref={close}
        type="button"
        aria-label={t('common.close')}
        onClick={(e) => {
          e.stopPropagation();
          onClose();
        }}
        className="absolute top-[calc(env(safe-area-inset-top)+8px)] right-[calc(env(safe-area-inset-right)+8px)] grid size-11 place-items-center rounded-full border-0 bg-transparent p-0 text-white"
      >
        <Icon name="close" size={24} />
      </button>
    </div>,
    document.body,
  );
}
