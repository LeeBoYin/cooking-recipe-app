import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { UNSAFE_createBrowserHistory as createBrowserHistory, Router, type Location, type NavigationType } from 'react-router';
import { mark, pressedAt } from '../../perf/marks.ts';
import { safeStorage } from '../../pwa/bootDiagnostics.ts';
import { isIos } from '../../pwa/install.ts';
import { useBackLayer } from '../../ui/useBackLayer.ts';
import { takeBackState } from './backState.ts';
import { forgetFeedBelow, isAboveFeedBelow, needsFeedBelow, padFeedAfterTouch, rememberFeedBelow, takeExitToFeed } from './backStack.ts';
import { resetNav } from './navVisibility.ts';
import { decideTransition, systemBackAnimates } from './pageTransition.ts';
import { screenOf } from './ScreenTracker.tsx';
import { createScrollMemory, restoreScroll, type RestoreEnv, type ScrollRestore } from './scrollMemory.ts';

// 取代 <BrowserRouter>：react-router 8 只有 <RouterProvider>（資料路由）會用 View Transitions，
// 而且瀏覽器上一頁（POP）它不播。這裡自己接 history，在換畫面的那一刻包一層 document.startViewTransition。
// 動畫的樣子在 styles.css（html[data-vt]），判斷規則在 pageTransition.ts。

const MARK_MS = 1500;

function isStandalone(): boolean {
  return (navigator as { standalone?: boolean }).standalone === true || window.matchMedia('(display-mode: standalone)').matches;
}

function historyIdx(): number {
  return (window.history.state as { idx?: number } | null)?.idx ?? 0;
}

const INPUT_EVENTS = ['pointerdown', 'touchstart', 'wheel', 'keydown'] as const;

const restoreEnv: RestoreEnv = {
  y: () => window.scrollY,
  scrollTo: (top) => {
    window.scrollTo({ top, behavior: 'instant' });
    // 還原位置不是使用者在捲：用還原後的位置重新起算，導覽才會照「換頁先顯示」
    resetNav();
  },
  onResize: (cb) => {
    const observer = new ResizeObserver(cb);
    observer.observe(document.body);
    return () => observer.disconnect();
  },
  onUserInput: (cb) => {
    INPUT_EVENTS.forEach((e) => window.addEventListener(e, cb, { capture: true, passive: true }));
    return () => INPUT_EVENTS.forEach((e) => window.removeEventListener(e, cb, { capture: true }));
  },
  after: (ms, cb) => {
    const timer = setTimeout(cb, ms);
    return () => clearTimeout(timer);
  },
};

export function TransitionRouter({ isInner, children }: { isInner: (pathname: string) => boolean; children: ReactNode }) {
  const historyRef = useRef<ReturnType<typeof createBrowserHistory>>(null);
  if (!historyRef.current) {
    // 要在 createBrowserHistory 之前看：它會把沒有 idx 的這一筆補成第 0 筆
    const feedBelow = needsFeedBelow(window.history.state, window.location.pathname, isInner);
    rememberFeedBelow(safeStorage('session'), window.history.state, feedBelow);
    const created = createBrowserHistory({ v5Compat: true });
    // 從外面直接打開內頁：這一筆換成動態、再把內頁推上去，返回與左滑才回得到動態（backStack.ts）
    if (feedBelow) {
      const { pathname, search, hash } = created.location;
      created.replace('/');
      created.push({ pathname, search, hash });
    }
    historyRef.current = created;
  }
  const history = historyRef.current;

  const [state, setState] = useState<{ action: NavigationType; location: Location }>({
    action: history.action,
    location: history.location,
  });
  const current = useRef({ location: history.location, idx: historyIdx() });
  const markedAt = useRef(0);
  // 按下返回按鈕的那一刻（效能量測用）：畫面要等瀏覽器的 popstate 才換
  const backPressedAt = useRef(0);
  // 正在用「換成動態」代替返回（backStack.ts）：照樣播返回的轉場
  const exitingToFeed = useRef(false);
  // 跟著這個元件走：登出或換帳號會重新掛載（App.tsx），不沿用上一個人的位置
  const scrollMemory = useRef(createScrollMemory());
  const restoring = useRef<ScrollRestore>(null);

  // App 內的 navigate(-1)（返回按鈕）會走到這裡，先做記號；手勢與瀏覽器的上一頁不會
  const nav = useMemo(
    () => ({
      createHref: history.createHref,
      encodeLocation: history.encodeLocation,
      push: history.push,
      replace: history.replace,
      go: (delta: number) => {
        if (delta < 0) {
          markedAt.current = Date.now();
          backPressedAt.current = pressedAt();
        }
        if (takeExitToFeed(safeStorage('session'), window.history.state, delta)) {
          exitingToFeed.current = true;
          history.replace('/');
          return;
        }
        history.go(delta);
      },
    }),
    [history],
  );

  // 在墊出來的那一頁，Android 的返回和頂端列的返回一樣換成動態（backStack.ts）
  useBackLayer('page', () => nav.go(-1), isAboveFeedBelow(safeStorage('session'), window.history.state));

  // iPhone 的左滑會跳過打開時墊的那一筆：第一次碰畫面、手指放開時再墊一次（backStack.ts）
  useEffect(() => {
    if (!isIos() || !isAboveFeedBelow(safeStorage('session'), window.history.state)) return;
    const onTouchEnd = () => {
      // 系統還不當成使用者的操作時，墊了也會被跳過：等下一次
      if (navigator.userActivation?.isActive === false) return;
      window.removeEventListener('touchend', onTouchEnd, true);
      const idx = padFeedAfterTouch(safeStorage('session'), window.history, window.location.href);
      if (idx !== null) current.current.idx = idx;
    };
    window.addEventListener('touchend', onTouchEnd, { capture: true, passive: true });
    return () => window.removeEventListener('touchend', onTouchEnd, true);
  }, []);

  useLayoutEffect(() => {
    // 捲動位置自己記，才能在轉場的換畫面那一刻還原
    const prevRestoration = window.history.scrollRestoration;
    window.history.scrollRestoration = 'manual';
    const memory = scrollMemory.current;
    const unlisten = history.listen((update) => {
      const { action } = update;
      // 返回時帶回去的 state 只放在這一次的畫面上，不寫進瀏覽紀錄：之後再回到那一頁不會重來
      const back = takeBackState();
      const location = action === 'POP' && back ? { ...update.location, state: back } : update.location;
      const prev = current.current;
      const nextIdx = historyIdx();
      if (action === 'POP') forgetFeedBelow(safeStorage('session'), window.history.state);
      // 同一頁換網址（切換分段）時，還原到一半的繼續做
      const samePath = prev.location.pathname === location.pathname;
      const pending = samePath ? null : restoring.current;
      memory.save(prev.location, pending ? pending.leave() : window.scrollY);
      if (pending) restoring.current = null;
      const top = memory.target(action, prev.location, location);
      const marked = Date.now() - markedAt.current < MARK_MS;
      markedAt.current = 0;
      const exiting = exitingToFeed.current;
      exitingToFeed.current = false;
      if (!samePath) {
        mark({
          type: 'go',
          at: marked && (action === 'POP' || exiting) ? backPressedAt.current : pressedAt(),
          from: screenOf(prev.location.pathname),
          to: screenOf(location.pathname),
          // 程式自己的轉址：取代目前這一頁，而且不是使用者的操作觸發的
          auto: action === 'REPLACE' && !/^(click|key|pointer|submit|change|close)/.test(window.event?.type ?? ''),
        });
      }
      current.current = { location, idx: nextIdx };

      const apply = () => {
        flushSync(() => setState({ action, location }));
        if (top === null) return;
        restoring.current?.leave();
        restoring.current = restoreScroll(top, restoreEnv);
      };

      // 同一頁換網址（全螢幕的編輯畫面推一筆紀錄、切換分段）不換畫面，不播滑入滑出
      const direction = samePath ? null : exiting ? 'back' : decideTransition({
        action,
        prevIdx: prev.idx,
        nextIdx,
        prevInner: isInner(prev.location.pathname),
        nextInner: isInner(location.pathname),
        marked,
        systemBackAnimates: systemBackAnimates(navigator.userAgent, isStandalone()),
      });
      // 畫面還在背景（點推播叫到前面的途中）時瀏覽器不播，直接換
      if (!direction || typeof document.startViewTransition !== 'function' || document.visibilityState === 'hidden') {
        apply();
        return;
      }
      const root = document.documentElement;
      root.dataset.vt = direction;
      const t = document.startViewTransition(apply);
      void t.finished.finally(() => {
        delete root.dataset.vt;
      });
    });
    return () => {
      unlisten();
      restoring.current?.leave();
      window.history.scrollRestoration = prevRestoration;
    };
  }, [history, isInner]);

  return (
    <Router location={state.location} navigationType={state.action} navigator={nav}>
      {children}
    </Router>
  );
}
