import { useSyncExternalStore } from 'react';
import { refreshStatusBar } from './statusBar.ts';

// 外觀：跟著手機、淺色、深色。選擇存在這支手機的瀏覽器（只是顯示偏好）。
// 「跟著手機」時不設 data-theme，由 CSS 的 prefers-color-scheme 決定。
export type ThemeChoice = 'system' | 'light' | 'dark';
export const THEME_CHOICES: ThemeChoice[] = ['system', 'light', 'dark'];
const KEY = 'theme';
// 和 17 第二節的 bg 一致（手機狀態列的顏色）
const BG = { light: '#ffffff', dark: '#0f0f0f' } as const;

const listeners = new Set<() => void>();

export function readTheme(): ThemeChoice {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'light' || v === 'dark' ? v : 'system';
  } catch {
    return 'system';
  }
}

function resolved(choice: ThemeChoice): 'light' | 'dark' {
  if (choice !== 'system') return choice;
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

// 設好 <html data-theme> 與手機狀態列的顏色
export function applyTheme(choice: ThemeChoice = readTheme()): void {
  const root = document.documentElement;
  if (choice === 'system') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', choice);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', BG[resolved(choice)]);
  refreshStatusBar();
}

export function setTheme(choice: ThemeChoice): void {
  try {
    if (choice === 'system') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, choice);
  } catch {
    // 讀寫不到瀏覽器儲存空間時，這次還是照選的顯示
  }
  applyTheme(choice);
  listeners.forEach((l) => l());
}

// 啟動時呼叫一次；「跟著手機」時手機切換深淺色要即時跟上
export function initTheme(): void {
  applyTheme();
  window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener('change', () => {
    applyTheme();
  });
}

export function useTheme(): ThemeChoice {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    readTheme,
    () => 'system' as ThemeChoice,
  );
}
