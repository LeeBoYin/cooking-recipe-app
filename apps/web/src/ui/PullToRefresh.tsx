import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { t } from '../i18n/index.ts';
import { replaceLastFeed } from '../features/feed/lastFeed.ts';
import { Icon } from '../features/shell/Icon.tsx';
import { isFeedCardSocial } from '../features/social/socialQueries.ts';
import { useToast } from '../features/shell/Toast.tsx';
import {
  HOLD_OFFSET,
  canStartPull,
  classifyPull,
  pullDistance,
  pullProgress,
  reachedThreshold,
} from './pullToRefresh.ts';

const BACK_MS = 220; // 彈回去
const MIN_SPIN_MS = 500; // 轉圈至少轉這麼久，免得一閃而過
const CIRCLE = 24;
const R = 10;
const CIRC = 2 * Math.PI * R;

type Phase = 'idle' | 'pulling' | 'ready' | 'refreshing';

// 下拉時要擋掉瀏覽器自己的下拉重新整理與橡皮筋（Android Chrome、iOS 的 standalone），
// 只在有下拉元件的頁面開著；換頁時新舊頁可能同時掛著，所以用計數
let mounted = 0;
function lockOverscroll() {
  if (mounted++ === 0) document.documentElement.style.overscrollBehaviorY = 'contain';
  return () => {
    if (--mounted === 0) document.documentElement.style.overscrollBehaviorY = '';
  };
}

// 重新抓目前畫面上正在用的資料（不是整頁重新載入）；失敗時 throw，讓下拉元件顯示網路錯誤。
// 動態卡片上的反應快取不各自重讀：動態重讀時 primeSocial 會整批更新（見 isFeedCardSocial）
export function useRefetchActive() {
  const qc = useQueryClient();
  return () => {
    replaceLastFeed(qc);
    return qc.refetchQueries({ type: 'active', predicate: (q) => !isFeedCardSocial(q) }, { throwOnError: true });
  };
}

const REFRESH_EVENT = 'zhusha:refresh';

// 點分頁或字標「回到最上面」：還沒在頂端就捲回去；已經在頂端、而且這頁要重新整理時，
// 請畫面上的下拉元件跑一次（同一個轉圈和錯誤提示）
export function backToTop({ refresh }: { refresh: boolean }) {
  if (window.scrollY > 0) {
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
  } else if (refresh) {
    window.dispatchEvent(new Event(REFRESH_EVENT));
  }
}

// 下拉重新整理（17 第七節）：只有整頁在最上面、一指往下拉才接手。
// 拉的時候：內容用 position: relative 的 top 往下移（不用 transform，免得 fixed 的子元素被拖著跑）；
// 頂端列用 --ptr-pull 反向抵銷，所以頂端列不動、圓圈出現在它下面，也就不會和「捲動時收起導覽」互相影響
// （拉的時候一定在 56px 以內，導覽本來就顯示）。
// touchmove 先用 passive: false 掛著，但直到判斷成直向往下拉才 preventDefault：橫向滑照片、往上捲、兩指放大都不碰。
export function PullToRefresh({ onRefresh, children }: { onRefresh: () => Promise<unknown>; children: ReactNode }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const arcRef = useRef<SVGCircleElement>(null);
  const [phase, setPhase] = useState<Phase>('idle');
  const toast = useToast();
  const latest = useRef({ onRefresh, toast });
  latest.current = { onRefresh, toast };

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    let mode: 'idle' | 'pending' | 'pulling' | 'ignored' = 'idle';
    let busy = false;
    let sx = 0;
    let sy = 0;
    let dist = 0;
    let ready = false;
    let raf = 0;
    let alive = true;
    const unlock = lockOverscroll();
    const reduce = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const render = (d: number) => {
      dist = d;
      root.style.setProperty('--ptr-pull', `${d}px`);
      const box = boxRef.current;
      if (box) {
        box.style.top = `calc(var(--ptr-top, 48px) - ${d}px)`;
        box.style.height = `${d}px`;
        box.style.visibility = d > 0 ? 'visible' : 'hidden';
      }
      if (!busy) arcRef.current?.setAttribute('stroke-dashoffset', String(CIRC * (1 - pullProgress(d))));
    };

    const animateTo = (target: number, done?: () => void) => {
      cancelAnimationFrame(raf);
      const from = dist;
      if (reduce() || from === target) {
        render(target);
        done?.();
        return;
      }
      const t0 = performance.now();
      const step = (now: number) => {
        const k = Math.min((now - t0) / BACK_MS, 1);
        render(from + (target - from) * (1 - Math.pow(1 - k, 3)));
        if (k < 1) raf = requestAnimationFrame(step);
        else done?.();
      };
      raf = requestAnimationFrame(step);
    };

    const setReady = (r: boolean) => {
      if (r === ready) return;
      ready = r;
      setPhase(r ? 'ready' : 'pulling');
      if (r) navigator.vibrate?.(10); // Android 震動一下；iPhone 沒有這個 API，什麼都不會發生
    };

    const reset = () => {
      mode = 'idle';
      ready = false;
      setPhase('idle');
      animateTo(0);
    };

    const refresh = async () => {
      busy = true;
      ready = false;
      setPhase('refreshing');
      animateTo(HOLD_OFFSET);
      const started = Date.now();
      try {
        await latest.current.onRefresh();
      } catch {
        if (alive) latest.current.toast(t('refresh.error'));
      }
      const wait = MIN_SPIN_MS - (Date.now() - started);
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      if (!alive) return;
      busy = false;
      mode = 'idle';
      setPhase('idle');
      animateTo(0);
    };

    // 手指碰到的區塊（往上到頁面最外層）如果自己是可捲的、而且已經捲離最上面，就讓它自己捲
    const innerScrolled = (target: EventTarget | null) => {
      for (let n = target as HTMLElement | null; n && n !== document.body; n = n.parentElement) {
        if (n.scrollTop > 0 && n.scrollHeight > n.clientHeight) {
          const oy = getComputedStyle(n).overflowY;
          if (oy === 'auto' || oy === 'scroll') return true;
        }
      }
      return false;
    };

    const onStart = (e: TouchEvent) => {
      if (mode === 'pulling') {
        // 第二根手指放上來（兩指放大）：放棄這次下拉
        if (e.touches.length > 1) reset();
        return;
      }
      const ok = canStartPull({
        touches: e.touches.length,
        scrollTop: window.scrollY,
        busy,
        modalOpen: !!document.querySelector('[role="dialog"][aria-modal="true"]'),
        innerScrolled: innerScrolled(e.target),
      });
      mode = ok ? 'pending' : 'ignored';
      if (ok) {
        sx = e.touches[0]?.clientX ?? 0;
        sy = e.touches[0]?.clientY ?? 0;
        cancelAnimationFrame(raf);
      }
    };

    const onMove = (e: TouchEvent) => {
      if (mode === 'idle' || mode === 'ignored') return;
      if (e.touches.length !== 1) {
        if (mode === 'pulling') reset();
        else mode = 'ignored';
        return;
      }
      const x = e.touches[0]?.clientX ?? 0;
      const y = e.touches[0]?.clientY ?? 0;
      if (mode === 'pending') {
        const intent = classifyPull(x - sx, y - sy);
        if (intent === 'wait') return;
        if (intent === 'ignore' || window.scrollY > 0) {
          mode = 'ignored';
          return;
        }
        mode = 'pulling';
        setPhase('pulling');
      }
      // 直向往下拉：自己接手，不讓瀏覽器同時捲動或做原生的下拉重新整理
      if (e.cancelable) e.preventDefault();
      const d = pullDistance(y - sy);
      render(d);
      setReady(reachedThreshold(d));
    };

    const onEnd = () => {
      if (mode !== 'pulling') {
        mode = 'idle';
        return;
      }
      if (reachedThreshold(dist)) {
        mode = 'idle';
        void refresh();
      } else {
        reset();
      }
    };

    const onCancel = () => {
      if (mode === 'pulling') reset();
      else mode = 'idle';
    };

    const onRequest = () => {
      if (!busy && mode === 'idle') void refresh();
    };

    window.addEventListener(REFRESH_EVENT, onRequest);
    root.addEventListener('touchstart', onStart, { passive: true });
    root.addEventListener('touchmove', onMove, { passive: false });
    root.addEventListener('touchend', onEnd, { passive: true });
    root.addEventListener('touchcancel', onCancel, { passive: true });
    return () => {
      alive = false;
      unlock();
      cancelAnimationFrame(raf);
      window.removeEventListener(REFRESH_EVENT, onRequest);
      root.removeEventListener('touchstart', onStart);
      root.removeEventListener('touchmove', onMove);
      root.removeEventListener('touchend', onEnd);
      root.removeEventListener('touchcancel', onCancel);
    };
  }, []);

  const spinning = phase === 'refreshing';
  return (
    <div ref={rootRef} className="ptr-root">
      <div
        ref={boxRef}
        aria-hidden
        data-testid="ptr-indicator"
        className="pointer-events-none absolute inset-x-0 flex items-center justify-center overflow-hidden"
        style={{ top: 'var(--ptr-top, 48px)', height: 0, visibility: 'hidden' }}
      >
        <span className={`grid size-6 place-items-center ${phase === 'ready' || spinning ? 'text-ink' : 'text-ink-muted'}`}>
          {/* 減少動態：轉圈改成靜止的圖示 */}
          {spinning && <Icon name="retry" size={CIRCLE} className="hidden motion-reduce:block" />}
          <svg
            width={CIRCLE}
            height={CIRCLE}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            className={spinning ? 'animate-spin motion-reduce:hidden' : ''}
          >
            <circle
              ref={arcRef}
              cx="12"
              cy="12"
              r={R}
              strokeDasharray={CIRC}
              strokeDashoffset={spinning ? CIRC * 0.25 : CIRC}
              transform="rotate(-90 12 12)"
            />
          </svg>
        </span>
      </div>
      <div role="status" className="sr-only">{spinning ? t('refresh.loading') : ''}</div>
      {children}
    </div>
  );
}

// 四個分頁（動態、我的菜、想做、「我」）和朋友的頁面用的：下拉時重新抓這一頁正在用的資料
export function RefreshPage({ children }: { children: ReactNode }) {
  const refetch = useRefetchActive();
  return <PullToRefresh onRefresh={refetch}>{children}</PullToRefresh>;
}
