import { useCallback, useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useLocation } from 'react-router';
import { CLOSE_VELOCITY } from './swipeDismiss.ts';
import { useBackLayer } from './useBackLayer.ts';
import { useContainTouchScroll } from './useContainTouchScroll.ts';
import { useVisualViewportFit } from './useVisualViewportFit.ts';

// 底部抽屜的共用外框。
// 可拖曳關閉：
// - 把手永遠能拖；內容在最上面（scrollTop 為 0）時，往下拉也是拖抽屜，否則是捲內容。
// - 跟手：抽屜位移等於手指位移，背景遮罩跟著變淡。
// - 放開時位移超過抽屜高度的 25%，或往下速度超過 0.5px/ms 就關；沒過就彈回（拖到一半推回去也算沒過）。
// - prefers-reduced-motion：不放動畫，直接關或回原位。
// - 內容已經捲到最底（內容不足一屏、不用捲也算）時，手指繼續往上拉：整個抽屜跟著往上位移（有阻力，最多 PULL_MAX），放開彈回，
//   讓人知道已經到底、沒有更多了（原生的橡皮筋被關掉了，所以自己做；捲到一半才碰到底的同一次滑動也算；減少動態時不做）。
// 打開：抽屜從下方滑上來、遮罩淡入（reduced-motion 直接出現）。
// 關閉（按鈕、遮罩、Escape、拖曳、Android 的返回）一律先滑下去、遮罩淡出，動畫結束才呼叫 onClose 讓上層卸載；
// 內容裡的按鈕要關抽屜時，用 children 的函式形式拿到 requestClose，不要直接把上層的狀態清掉（那樣會沒有關閉動畫）。
// locked：做事做到一半不能關（遮罩、Escape、拖曳、Android 的返回都不會關）；內容裡的按鈕拿到的函式一定會關，做完自己關。
// 內容放在可捲動的 body 裡，把手固定在上方。
// size：固定高度的白底面板，高度跟著鍵盤上方的可見範圍，header、footer 固定不跟著捲。
// 這兩種面板的滑動都不傳到整個網頁。tall 約 85%；half 約 60%：後面的頁面看得到，遮罩淡一點、點了不關。
// onClosing：確定要關、動畫開始時就叫（正在做的事要在這時取消）。
const CLOSE_RATIO = 0.25;
const PULL_MAX = 56; // 到底再往上拉，抽屜最多被拉起幾 px
const SLOP = 6; // 手指移動超過這個距離才判斷是拖還是捲
const ANIM_MS = 220; // 和下層頁轉場同一組：約 220ms、ease-out

type Drag = {
  x: number;
  y: number;
  decided: boolean;
  active: boolean;
  // 往上捲內容的那一次滑動：碰到底之後可以把抽屜往上拉；pullFrom 是開始拉的那一刻的手指位置
  scrolling: boolean;
  pullFrom: number | null;
  fromHandle: boolean;
  samples: { t: number; y: number }[];
  offset: number;
};

// 拉得越多越吃力，漸近 PULL_MAX
const damp = (pull: number) => PULL_MAX * (1 - Math.exp(-pull / (PULL_MAX * 1.6)));

const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export function Sheet({
  label,
  onClose,
  locked = false,
  size,
  onClosing,
  header,
  footer,
  children,
}: {
  label: string;
  onClose: () => void;
  locked?: boolean;
  size?: 'tall' | 'half';
  onClosing?: () => void;
  header?: (requestClose: () => void) => ReactNode;
  footer?: (requestClose: () => void) => ReactNode;
  children: ReactNode | ((requestClose: () => void) => ReactNode);
}) {
  const root = useRef<HTMLDivElement>(null);
  const track = !!size;
  const viewport = useVisualViewportFit(root, track);
  useContainTouchScroll(root, track);
  const backdrop = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const handle = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  const closing = useRef(false);
  const closingRef = useRef(onClosing);
  closingRef.current = onClosing;
  const lockedRef = useRef(locked);
  lockedRef.current = locked;
  const closeTimer = useRef<number | undefined>(undefined);

  useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);

  const slideTo = (offset: number, fade: number) => {
    const panelEl = panel.current;
    const backdropEl = backdrop.current;
    if (!panelEl || !backdropEl) return;
    panelEl.style.transition = `transform ${ANIM_MS}ms ease-out`;
    panelEl.style.transform = offset === 0 ? '' : `translateY(${offset}px)`;
    backdropEl.style.transition = `opacity ${ANIM_MS}ms ease-out`;
    backdropEl.style.opacity = String(fade);
  };

  // 先滑下去再呼叫 onClose；已經在關（含拖曳已經帶出去）就不重複
  const closeNow = useCallback(() => {
    if (closing.current) return;
    closing.current = true;
    closingRef.current?.();
    const panelEl = panel.current;
    if (reduced() || !panelEl) {
      closeRef.current();
      return;
    }
    slideTo(panelEl.offsetHeight || 1, 0);
    closeTimer.current = window.setTimeout(() => closeRef.current(), ANIM_MS);
  }, []);
  // 遮罩、Escape、拖曳用這個：鎖住的時候不關
  const requestClose = useCallback(() => {
    if (!lockedRef.current) closeNow();
  }, [closeNow]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') requestClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [requestClose]);

  useBackLayer('overlay', requestClose);

  // 打開：先放在畫面下方、遮罩全透明，下一個 frame 再滑上來
  useLayoutEffect(() => {
    const panelEl = panel.current;
    const backdropEl = backdrop.current;
    if (!panelEl || !backdropEl || reduced()) return;
    panelEl.style.transition = 'none';
    panelEl.style.transform = 'translateY(100%)';
    backdropEl.style.transition = 'none';
    backdropEl.style.opacity = '0';
    void panelEl.offsetHeight; // 強制 reflow，讓起點生效
    slideTo(0, 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => () => window.clearTimeout(closeTimer.current), []);

  // 換頁（網址改變）時自動關掉，不播動畫（17 第五節）
  const { key: locationKey } = useLocation();
  const firstLocation = useRef(locationKey);
  useEffect(() => {
    if (locationKey === firstLocation.current || closing.current) return;
    closing.current = true;
    closingRef.current?.();
    closeRef.current();
  }, [locationKey]);

  useEffect(() => {
    const panelEl = panel.current;
    const backdropEl = backdrop.current;
    const bodyEl = body.current;
    const handleEl = handle.current;
    if (!panelEl || !backdropEl || !bodyEl || !handleEl) return;
    let drag: Drag | null = null;

    function place(offset: number, animate: boolean, fade: number) {
      const tr = animate ? `${ANIM_MS}ms ease-out` : 'none';
      panelEl!.style.transition = animate ? `transform ${tr}` : 'none';
      panelEl!.style.transform = offset === 0 ? '' : `translateY(${offset}px)`;
      backdropEl!.style.transition = animate ? `opacity ${tr}` : 'none';
      backdropEl!.style.opacity = String(fade);
    }

    function start(x: number, y: number, t: number, target: EventTarget | null) {
      if (closing.current || lockedRef.current) return;
      drag = { x, y, decided: false, active: false, scrolling: false, pullFrom: null, fromHandle: target instanceof Node && handleEl!.contains(target), samples: [{ t, y }], offset: 0 };
    }

    // 回傳 true 代表這次移動是拖抽屜（呼叫端要擋掉原本的捲動）
    function move(x: number, y: number, t: number): boolean {
      if (!drag) return false;
      const dx = x - drag.x;
      const dy = y - drag.y;
      if (!drag.decided) {
        if (Math.abs(dy) < SLOP && Math.abs(dx) < SLOP) return false;
        drag.decided = true;
        drag.active = dy > 0 && Math.abs(dy) > Math.abs(dx) && (drag.fromHandle || bodyEl!.scrollTop <= 0);
        drag.scrolling = !drag.active && !drag.fromHandle && dy < 0 && Math.abs(dy) > Math.abs(dx) && !reduced();
        if (!drag.active && !drag.scrolling) {
          drag = null;
          return false;
        }
      }
      if (drag.scrolling) return pull(drag, y);
      drag.offset = Math.max(0, dy);
      drag.samples.push({ t, y });
      if (drag.samples.length > 6) drag.samples.shift();
      const h = panelEl!.offsetHeight || 1;
      place(drag.offset, false, Math.max(0, 1 - drag.offset / h));
      return true;
    }

    // 往上捲內容的那一次滑動：內容還捲得動就放行；捲到底了，再往上拉的部分拿來拉起抽屜。回傳 true 代表要擋掉原本的捲動
    function pull(d: Drag, y: number): boolean {
      const atBottom = bodyEl!.scrollTop + bodyEl!.clientHeight >= bodyEl!.scrollHeight - 1;
      if (!atBottom) {
        d.pullFrom = null;
        return false;
      }
      d.pullFrom ??= y;
      const amount = d.pullFrom - y;
      if (amount <= 0) {
        // 往回推到原位：把起點跟著手指，再往上拉才重新算
        d.pullFrom = y;
        d.offset = 0;
        place(0, false, 1);
        return true;
      }
      d.offset = -damp(amount);
      place(d.offset, false, 1);
      return true;
    }

    function end() {
      const d = drag;
      drag = null;
      if (d?.scrolling && d.offset < 0) {
        place(0, true, 1);
        return;
      }
      if (!d || !d.active) return;
      const first = d.samples[0]!;
      const last = d.samples[d.samples.length - 1]!;
      const velocity = last.t > first.t ? (last.y - first.y) / (last.t - first.t) : 0;
      const h = panelEl!.offsetHeight || 1;
      if (d.offset > h * CLOSE_RATIO || velocity > CLOSE_VELOCITY) {
        requestClose();
      } else if (reduced()) {
        place(0, false, 1);
      } else {
        place(0, true, 1);
      }
    }

    const onTouchStart = (e: TouchEvent) => {
      const t = e.touches[0];
      if (e.touches.length === 1 && t) start(t.clientX, t.clientY, e.timeStamp, e.target);
      else drag = null;
    };
    const onTouchMove = (e: TouchEvent) => {
      const t = e.touches[0];
      if (t && move(t.clientX, t.clientY, e.timeStamp) && e.cancelable) e.preventDefault();
    };
    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || e.button !== 0) return;
      handleEl.setPointerCapture(e.pointerId);
      start(e.clientX, e.clientY, e.timeStamp, e.target);
    };
    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerType === 'mouse') move(e.clientX, e.clientY, e.timeStamp);
    };
    const onPointerUp = (e: PointerEvent) => {
      if (e.pointerType === 'mouse') end();
    };

    panelEl.addEventListener('touchstart', onTouchStart, { passive: true });
    panelEl.addEventListener('touchmove', onTouchMove, { passive: false });
    panelEl.addEventListener('touchend', end);
    panelEl.addEventListener('touchcancel', end);
    handleEl.addEventListener('pointerdown', onPointerDown);
    handleEl.addEventListener('pointermove', onPointerMove);
    handleEl.addEventListener('pointerup', onPointerUp);
    handleEl.addEventListener('pointercancel', onPointerUp);
    return () => {
      panelEl.removeEventListener('touchstart', onTouchStart);
      panelEl.removeEventListener('touchmove', onTouchMove);
      panelEl.removeEventListener('touchend', end);
      panelEl.removeEventListener('touchcancel', end);
      handleEl.removeEventListener('pointerdown', onPointerDown);
      handleEl.removeEventListener('pointermove', onPointerMove);
      handleEl.removeEventListener('pointerup', onPointerUp);
      handleEl.removeEventListener('pointercancel', onPointerUp);
    };
  }, [requestClose]);

  // 掛到 body：放在有 backdrop-filter／transform 的祖先裡（例如頂端列）時，fixed 會改以那個祖先為基準而縮小
  return createPortal(
    <div ref={root} className={`fixed z-50 flex items-end ${track && viewport ? 'inset-x-0' : 'inset-0'}`}>
      <div ref={backdrop} aria-hidden="true" onClick={size === 'half' ? undefined : requestClose} className={`absolute inset-0 bg-scrim`} />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        className={`relative mx-auto flex w-full max-w-[560px] flex-col rounded-t-sheet pb-[var(--kb-acc,0px)] after:absolute after:inset-x-0 after:top-full after:h-screen after:bg-surface after:content-[''] ${size === 'tall' ? 'h-[85%] bg-surface' : size === 'half' ? 'h-[60%] min-h-[min(320px,100%)] bg-surface' : 'max-h-[90dvh] bg-surface'}`}
      >
        <div ref={handle} data-sheet-handle="" className="flex flex-none cursor-grab touch-none justify-center pt-2.5 pb-2">
          <span aria-hidden="true" className="h-[5px] w-10 rounded-sm bg-surface-2" />
        </div>
        {header?.(closeNow)}
        <div
          ref={body}
          className={`flex min-h-0 flex-col gap-3 overflow-y-auto overscroll-contain ${size ? 'flex-1 px-4 py-3' : footer ? 'px-5' : 'px-5 pb-[max(env(safe-area-inset-bottom),16px)]'}`}
        >
          {typeof children === 'function' ? children(closeNow) : children}
        </div>
        {footer && (
          <div className={`flex-none pt-2 pb-[max(env(safe-area-inset-bottom),16px)] ${size ? 'px-4' : 'px-5'}`}>{footer(closeNow)}</div>
        )}
      </div>
    </div>,
    document.body,
  );
}
