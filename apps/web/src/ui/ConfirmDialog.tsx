import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useLocation } from 'react-router';
import { Button } from './Button.tsx';
import { useBackLayer } from './useBackLayer.ts';
import { useContainTouchScroll } from './useContainTouchScroll.ts';

// 確認（刪除、丟棄、封鎖、離開）用這個，放在畫面中間，不用 Sheet。
// 兩選一：左邊取消、右邊紅字的動作。有 primary 時是三選一，直排：primary、紅字的動作、取消。
// 打開時焦點在取消，避免誤按。點遮罩、Escape、Android 的返回等於取消；busy 時不能關。
// 取消與 onConfirm 拿到的 close 先淡出再呼叫 onClose；換頁時直接關掉。prefers-reduced-motion：不放動畫。
const ANIM_MS = 150;

const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export function ConfirmDialog({
  title,
  body,
  confirmLabel,
  cancelLabel,
  primary,
  busy = false,
  onConfirm,
  onClose,
}: {
  title: string;
  body?: string;
  confirmLabel: string;
  cancelLabel: string;
  primary?: { label: string; onClick: () => void };
  busy?: boolean;
  onConfirm: (close: () => void) => void;
  onClose: () => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const backdrop = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const closing = useRef(false);
  const busyRef = useRef(busy);
  busyRef.current = busy;
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const timer = useRef<number | undefined>(undefined);
  useContainTouchScroll(root);

  const show = (visible: boolean) => {
    const p = panel.current;
    const b = backdrop.current;
    if (!p || !b) return;
    p.style.transition = `opacity ${ANIM_MS}ms ease-out, transform ${ANIM_MS}ms ease-out`;
    p.style.opacity = visible ? '1' : '0';
    p.style.transform = visible ? '' : 'scale(0.96)';
    b.style.transition = `opacity ${ANIM_MS}ms ease-out`;
    b.style.opacity = visible ? '1' : '0';
  };

  useLayoutEffect(() => {
    const p = panel.current;
    const b = backdrop.current;
    if (!p || !b || reduced()) return;
    p.style.transition = 'none';
    p.style.opacity = '0';
    p.style.transform = 'scale(0.96)';
    b.style.transition = 'none';
    b.style.opacity = '0';
    void p.offsetHeight;
    show(true);
  }, []);

  const closeNow = useCallback(() => {
    if (closing.current) return;
    closing.current = true;
    if (reduced()) {
      closeRef.current();
      return;
    }
    show(false);
    timer.current = window.setTimeout(() => closeRef.current(), ANIM_MS);
  }, []);
  const requestClose = useCallback(() => {
    if (!busyRef.current) closeNow();
  }, [closeNow]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') requestClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [requestClose]);
  useBackLayer('overlay', requestClose);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const { key: locationKey } = useLocation();
  const firstLocation = useRef(locationKey);
  useEffect(() => {
    if (locationKey === firstLocation.current || closing.current) return;
    closing.current = true;
    closeRef.current();
  }, [locationKey]);

  const cancel = (
    <Button variant={primary ? 'text' : 'secondary'} className={primary ? '' : 'flex-1'} disabled={busy} autoFocus onClick={requestClose}>
      {cancelLabel}
    </Button>
  );
  const confirm = (
    <Button variant="secondary" className={`!text-error ${primary ? '' : 'flex-1'}`} disabled={busy} onClick={() => onConfirm(closeNow)}>
      {confirmLabel}
    </Button>
  );

  return createPortal(
    <div ref={root} className="fixed inset-0 z-50 flex items-center justify-center px-4">
      <div ref={backdrop} aria-hidden="true" onClick={requestClose} className="absolute inset-0 bg-scrim" />
      <div ref={panel} role="alertdialog" aria-modal="true" aria-label={title} className="relative flex w-full max-w-[320px] flex-col gap-3 rounded-sheet bg-surface p-5">
        <h2 className="m-0 break-words text-card-title font-bold">{title}</h2>
        {body && <p className="m-0 text-caption text-ink-muted">{body}</p>}
        {primary ? (
          <div className="flex flex-col gap-2">
            <Button disabled={busy} onClick={primary.onClick}>{primary.label}</Button>
            {confirm}
            {cancel}
          </div>
        ) : (
          <div className="mt-1 flex gap-3">
            {cancel}
            {confirm}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
