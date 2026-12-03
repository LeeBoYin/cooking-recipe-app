import { useEffect, useSyncExternalStore } from 'react';
import { useLocation } from 'react-router';

// 捲動時收起導覽（17 第四節）：往下累積捲 12px 收起、往上累積捲 24px 出現。
// 底部分頁列與內頁的頂端列共用同一個判斷，所以放在模組層級的小 store。
export const HIDE_AFTER = 12;
export const SHOW_AFTER = 24;
export const NEAR_TOP = 56;
const BOTTOM_SLACK = 2;

export type NavScrollState = { hidden: boolean; lastY: number; accum: number };

export type NavScrollInput = {
  y: number; // 目前的捲動位置
  maxY: number; // 最多能捲到哪裡（頁面高度減視窗高度）
  forceShow: boolean; // 鍵盤打開、面板打開
};

export const initialNavState: NavScrollState = { hidden: false, lastY: 0, accum: 0 };

// 純函式：給前一個狀態與這一格的捲動位置，回傳新的狀態
export function nextNavState(prev: NavScrollState, input: NavScrollInput): NavScrollState {
  // iOS 橡皮筋會捲到範圍外，先夾回來，免得回彈被當成往上捲
  const y = Math.min(Math.max(input.y, 0), Math.max(input.maxY, 0));
  const alwaysShow = input.forceShow || input.maxY <= 0 || y <= NEAR_TOP || y >= input.maxY - BOTTOM_SLACK;
  if (alwaysShow) return { hidden: false, lastY: y, accum: 0 };
  const delta = y - prev.lastY;
  if (delta === 0) return prev;
  // 換方向就重新累積
  const accum = Math.sign(delta) === Math.sign(prev.accum) ? prev.accum + delta : delta;
  let hidden = prev.hidden;
  if (accum >= HIDE_AFTER) hidden = true;
  else if (accum <= -SHOW_AFTER) hidden = false;
  return { hidden, lastY: y, accum };
}

// ---- store ----
let state = initialNavState;
const listeners = new Set<() => void>();
let teardown: (() => void) | undefined;

function keyboardOpen() {
  const v = window.visualViewport;
  if (v && v.height < window.innerHeight - 120) return true;
  const a = document.activeElement;
  return !!a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT' || (a as HTMLElement).isContentEditable);
}

function forceShow() {
  return keyboardOpen() || !!document.querySelector('[role="dialog"][aria-modal="true"]');
}

function commit(next: NavScrollState) {
  if (next === state) return;
  const changed = next.hidden !== state.hidden;
  state = next;
  if (changed) {
    document.documentElement.dataset.navHidden = String(next.hidden);
    listeners.forEach((l) => l());
  }
}

function update() {
  const doc = document.documentElement;
  commit(nextNavState(state, { y: window.scrollY, maxY: doc.scrollHeight - window.innerHeight, forceShow: forceShow() }));
}

export function resetNav() {
  commit({ hidden: false, lastY: window.scrollY, accum: 0 });
}

function start() {
  let frame = 0;
  const onScroll = () => {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      update();
    });
  };
  const show = () => resetNav();
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onScroll);
  document.addEventListener('focusin', show);
  window.visualViewport?.addEventListener('resize', onScroll);
  teardown = () => {
    cancelAnimationFrame(frame);
    window.removeEventListener('scroll', onScroll);
    window.removeEventListener('resize', onScroll);
    document.removeEventListener('focusin', show);
    window.visualViewport?.removeEventListener('resize', onScroll);
  };
}

function subscribe(l: () => void) {
  listeners.add(l);
  if (listeners.size === 1) start();
  return () => {
    listeners.delete(l);
    if (listeners.size === 0) {
      teardown?.();
      teardown = undefined;
      commit({ hidden: false, lastY: 0, accum: 0 });
    }
  };
}

// 導覽現在是不是收起的；換頁時先回到出現
export function useNavHidden(): boolean {
  const { pathname } = useLocation();
  useEffect(() => resetNav(), [pathname]);
  return useSyncExternalStore(subscribe, () => state.hidden, () => false);
}
