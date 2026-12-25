import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { t } from '../../i18n/index.ts';
import { classifySwipe, shouldDismissUp, upSwipeOffset, type Sample } from '../../ui/swipeDismiss.ts';
import { Icon } from './Icon.tsx';

type ToastAction = { label: string; onClick: () => void };
type ToastOptions = { action?: ToastAction; durationMs?: number };
type ToastState = { id: number; message: string; durationMs: number; action?: ToastAction };
type Pinned = { message: string; action: ToastAction; onDismiss: () => void };
type PinnedState = Pinned & { id: number; open: boolean };

const ToastContext = createContext<(message: string, options?: ToastOptions) => void>(() => {});
const PinnedContext = createContext<(pinned: Pinned | null) => void>(() => {});

const DEFAULT_MS = 4000;
const ACTION_MS = 6000;
const ENTER_MS = 320;
const LEAVE_MS = 200;
const BACK_MS = 200;
const SAMPLE_MS = 100; // 放開時的速度只看最後這段時間

const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// 畫面上方的一顆泡泡（17〈提示〉），兩種用法共用同一個位置、樣子與手勢：
// - 一般提示（useToast）：一次一則，幾秒後自己消失，浮在面板上面。
// - 留著的提示（usePinnedToast，例：「有新的分享」）：不自動消失，在面板底下。一般提示來的時候讓開，等它消失再滑回來。
// 頂端列的底邊在安全區域下 64px；泡泡從 28px 開始、一行高 44px，底邊在 72px，刻意超出頂端列 8px，兩條邊才不會貼齊。
// 外框一直都在，aria-live 才能讓讀屏軟體念出後來放進去的字。
const SLOT =
  'pointer-events-none fixed inset-x-3 top-[calc(env(safe-area-inset-top)+28px)] mx-auto flex max-w-[528px] justify-center';

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<ToastState | null>(null);
  const [pinned, setPinned] = useState<PinnedState | null>(null);
  const seq = useRef(0);

  const show = useCallback((message: string, options?: ToastOptions) => {
    seq.current += 1;
    setToast({
      id: seq.current,
      message,
      durationMs: options?.durationMs ?? (options?.action ? ACTION_MS : DEFAULT_MS),
      ...(options?.action ? { action: options.action } : {}),
    });
  }, []);
  const pin = useCallback((next: Pinned | null) => {
    seq.current += 1;
    const id = seq.current;
    // 收掉時先留著內容，滑出去的動畫做完才拿掉
    setPinned((now) => (next ? { ...next, id, open: true } : now && { ...now, open: false }));
  }, []);

  // 收起的動畫做完才拿掉；這時可能已經換成下一則，所以比對 id
  const toastHidden = (id: number) => {
    setToast((now) => (now?.id === id ? null : now));
    // 讓開的這段時間裡已經不需要的，不用再滑回來
    setPinned((now) => (now?.open ? now : null));
  };
  const pinnedHidden = (id: number, by: HideReason) => {
    if (by === 'swipe' && pinned?.id === id) pinned.onDismiss();
    // 只是讓開給一般提示的（還開著）留著，等一下再滑回來
    setPinned((now) => (now?.id === id && (by !== 'closed' || !now.open) ? null : now));
  };

  return (
    <ToastContext.Provider value={show}>
      <PinnedContext.Provider value={pin}>
        {children}
        <div role="status" aria-live="polite" className={`${SLOT} z-30`}>
          {pinned && (
            <Bubble
              key={pinned.id}
              message={pinned.message}
              action={pinned.action}
              wide
              open={pinned.open && !toast}
              onHidden={(by) => pinnedHidden(pinned.id, by)}
            />
          )}
        </div>
        <div role="status" aria-live="polite" className={`${SLOT} z-[60]`}>
          {toast && (
            <Bubble
              key={toast.id}
              message={toast.message}
              action={toast.action}
              durationMs={toast.durationMs}
              open
              onHidden={() => toastHidden(toast.id)}
            />
          )}
        </div>
      </PinnedContext.Provider>
    </ToastContext.Provider>
  );
}

type Drag = { pointerId: number; x: number; y: number; from: number | null; samples: Sample[] };

// 為什麼收起來：使用者按 ✕ 或滑掉、按了動作、時間到、外面要它收
type HideReason = 'swipe' | 'action' | 'timeout' | 'closed';

function Bubble({
  message,
  action,
  wide = false,
  durationMs,
  open,
  onHidden,
}: {
  message: string;
  action?: ToastAction | undefined;
  wide?: boolean; // 文字和動作合成一顆按鈕，點文字也算
  durationMs?: number; // 沒有就不自動消失
  open: boolean;
  onHidden: (by: HideReason) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const drag = useRef<Drag | null>(null);
  const leaving = useRef(false);
  const hidden = useRef(onHidden);
  useLayoutEffect(() => {
    hidden.current = onHidden;
  });

  const leave = useCallback((by: HideReason) => {
    const el = ref.current;
    if (!el || leaving.current) return;
    leaving.current = true;
    drag.current = null;
    clearTimeout(timer.current);
    el.inert = true;
    // 從現在的位置（可能滑到一半）收到畫面外
    const from = getComputedStyle(el).transform;
    const box = el.getBoundingClientRect();
    const away = `translateY(${-(el.offsetHeight + box.top + 40)}px)`;
    el.animate([{ transform: from }, { transform: away }], {
      duration: reduced() ? 0 : LEAVE_MS,
      easing: 'ease-in',
      fill: 'forwards',
    }).onfinish = () => hidden.current(by);
  }, []);

  const startTimer = useCallback(() => {
    clearTimeout(timer.current);
    if (durationMs !== undefined) timer.current = setTimeout(() => leave('timeout'), durationMs);
  }, [leave, durationMs]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (!open) {
      leave('closed');
      return;
    }
    leaving.current = false;
    el.inert = false;
    el.style.transform = '';
    el.getAnimations().forEach((a) => a.cancel());
    if (reduced()) return;
    const away = `translateY(${-el.getBoundingClientRect().bottom - 16}px)`;
    el.animate([{ transform: away }, { transform: 'none' }], {
      duration: ENTER_MS,
      easing: 'cubic-bezier(0.2, 1.2, 0.4, 1)',
    });
  }, [open, leave]);

  useEffect(() => {
    startTimer();
    return () => clearTimeout(timer.current);
  }, [startTimer]);

  const onPointerDown = (e: PointerEvent) => {
    if (leaving.current || drag.current || e.button !== 0) return;
    clearTimeout(timer.current); // 按著時不倒數
    drag.current = { pointerId: e.pointerId, x: e.clientX, y: e.clientY, from: null, samples: [] };
  };
  const onPointerMove = (e: PointerEvent) => {
    const d = drag.current;
    const el = ref.current;
    if (!d || !el || e.pointerId !== d.pointerId) return;
    if (d.from === null) {
      const direction = classifySwipe(e.clientX - d.x, e.clientY - d.y);
      if (direction !== 'up' && direction !== 'down') return;
      // 確定在滑才抓住手指：從 ✕ 或「復原」上起手也能滑，而且放開時不會按到它
      d.from = e.clientY;
      el.setPointerCapture(e.pointerId);
      el.getAnimations().forEach((a) => a.cancel());
    }
    const dy = e.clientY - d.from;
    d.samples = [...d.samples.filter((s) => e.timeStamp - s.t < SAMPLE_MS), { t: e.timeStamp, y: dy }];
    el.style.transform = `translateY(${upSwipeOffset(dy)}px)`;
  };
  const onPointerEnd = (e: PointerEvent) => {
    const d = drag.current;
    const el = ref.current;
    if (!d || !el || e.pointerId !== d.pointerId) return;
    drag.current = null;
    if (leaving.current) return;
    if (d.from !== null) {
      const dy = e.clientY - d.from;
      const recent = [...d.samples.filter((s) => e.timeStamp - s.t < SAMPLE_MS), { t: e.timeStamp, y: dy }];
      if (e.type === 'pointerup' && shouldDismissUp(dy, recent)) {
        leave('swipe');
        return;
      }
      const from = el.style.transform;
      el.style.transform = '';
      if (!reduced()) el.animate([{ transform: from }, { transform: 'none' }], { duration: BACK_MS, easing: 'ease-out' });
    }
    startTimer();
  };

  const act = () => {
    leave('action');
    action?.onClick();
  };

  return (
    <div
      ref={ref}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      className="pointer-events-auto flex min-h-11 max-w-full touch-none items-center rounded-[22px] border border-solid border-line bg-(--c-toast) pl-4 text-caption text-ink shadow-[var(--toast-shadow)] select-none"
    >
      {action && wide ? (
        <button
          type="button"
          onClick={act}
          className="-my-px flex min-h-11 min-w-0 items-center gap-3 border-0 bg-transparent p-0 pr-1 text-left text-caption text-ink"
        >
          <span className="min-w-0 py-2 leading-snug">{message}</span>
          <span className="shrink-0 font-bold text-brand-text">{action.label}</span>
        </button>
      ) : (
        <span className="min-w-0 flex-1 py-2 leading-snug">{message}</span>
      )}
      {action && !wide && (
        <button
          type="button"
          onClick={act}
          className="-my-px min-h-11 shrink-0 border-0 bg-transparent pr-1 pl-3 text-caption font-bold text-brand-text"
        >
          {action.label}
        </button>
      )}
      <button
        type="button"
        aria-label={t('common.close')}
        onClick={() => leave('swipe')}
        className="-my-px grid size-11 shrink-0 place-items-center border-0 bg-transparent p-0 text-ink-muted"
      >
        <Icon name="close" size={18} />
      </button>
    </div>
  );
}

export function useToast() {
  return useContext(ToastContext);
}

// 顯示一則留著的提示，null 就收起；離開這個畫面時也收起。文字換了才重新放，動作一律用最新的
export function usePinnedToast(pinned: Pinned | null) {
  const pin = useContext(PinnedContext);
  const latest = useRef(pinned);
  useEffect(() => {
    latest.current = pinned;
  });
  const message = pinned?.message;
  const label = pinned?.action.label;
  useEffect(() => {
    if (message === undefined || label === undefined) return;
    pin({
      message,
      action: { label, onClick: () => latest.current?.action.onClick() },
      onDismiss: () => latest.current?.onDismiss(),
    });
    return () => pin(null);
  }, [pin, message, label]);
}
