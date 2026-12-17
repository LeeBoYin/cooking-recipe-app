import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { ErrorBoundary } from './ui/ErrorBoundary.tsx';
import { installGlobalErrorReporting } from './data/errors.ts';
import { ToastProvider } from './features/shell/Toast.tsx';
import { startLastScreen } from './features/shell/lastScreen.ts';
import { flushBootReport, installLoadRecovery } from './pwa/bootDiagnostics.ts';
import { captureInstallPrompt } from './pwa/install.ts';
import { capturePushOpen } from './pwa/pushOpen.ts';
import { installNoZoom } from './ui/noZoom.ts';
import { installPress } from './ui/press.ts';
import { initTheme } from './ui/theme.ts';
import './styles.css';

installGlobalErrorReporting();
installLoadRecovery();
captureInstallPrompt();
capturePushOpen();
initTheme();
installNoZoom();
installPress();

const root = document.getElementById('root');
if (!root) throw new Error('找不到 #root');

const queryClient = new QueryClient({
  // staleTime：30 秒內回到看過的頁面直接用快取，不整頁重讀；之後回到畫面或 App 照樣重讀。
  // 下拉重新整理與各處的 invalidate 不受影響；要每次都讀新的，在該查詢自己設 staleTime: 0
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: true, staleTime: 30_000 } },
});

startLastScreen(queryClient);

createRoot(root).render(
  <StrictMode>
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <App />
        </ToastProvider>
      </QueryClientProvider>
    </ErrorBoundary>
  </StrictMode>,
);

// 啟動畫面（index.html 內嵌）：#root 有內容、第一個畫面可以顯示時淡出移除。
const splash = document.getElementById('splash');
if (!splash) flushBootReport();
if (splash) {
  const removeSplash = () => {
    observer.disconnect();
    // 第一個畫面出來了：把上次卡住的記錄送出
    flushBootReport();
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce) {
      splash.remove();
      return;
    }
    splash.classList.add('splash-out');
    splash.addEventListener('transitionend', () => splash.remove(), { once: true });
    window.setTimeout(() => splash.remove(), 600);
  };
  const observer = new MutationObserver(() => {
    if (root.childElementCount > 0) removeSplash();
  });
  observer.observe(root, { childList: true });
}
