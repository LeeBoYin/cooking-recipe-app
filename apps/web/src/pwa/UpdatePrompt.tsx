import { useState } from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { t } from '../i18n/index.ts';
import { markUpdateRequested } from './bootDiagnostics.ts';
import { hasUnsavedEdits } from './unsaved.ts';

const CHECK_MS = 60 * 60 * 1000;
// 新版 Service Worker 沒在這段時間內接手（有些 iOS 版本不發 controllerchange）也照樣重新載入
const RELOAD_FALLBACK_MS = 6000;
const ACTIVATE_WAIT_MS = 3000;

let reloading = false;

// 等新版 Service Worker 完全 activated（它會在這時清掉舊的預先快取、接手快取）才重新載入，
// 免得重新載入的第一批請求落在「舊快取已清、新快取還沒就緒」的空檔。只重新載入一次。
async function reloadWhenActivated(): Promise<void> {
  if (reloading) return;
  reloading = true;
  try {
    const sw = (await navigator.serviceWorker.getRegistration())?.active;
    if (sw && sw.state !== 'activated') {
      await new Promise<void>((resolve) => {
        const timer = window.setTimeout(resolve, ACTIVATE_WAIT_MS);
        sw.addEventListener('statechange', () => {
          if (sw.state === 'activated') {
            window.clearTimeout(timer);
            resolve();
          }
        });
      });
    }
  } catch {
    /* 照樣重新載入 */
  }
  window.location.reload();
}

// 偵測到新版時顯示更新提示（04 ADR-09），只有「重新整理」一個按鈕，不能略過。放在畫面下方、和提示（Toast）同一個位置：在底部分頁列或動作列上方 8px，導覽收起時跟著往下移（--bottom-ui，見 bottomUi.ts）；
// 提示出現時蓋在它上面幾秒，之後又看得到。
// 改到一半（還沒儲存）時，按「重新整理」先提醒，不直接重載；那時才有「先儲存」可以回去存。
export function UpdatePrompt() {
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onNeedReload: () => void reloadWhenActivated(),
    // 久沒重新載入的 App（手機常常整天開著）也要能發現新版：每小時檢查一次，回到前景時也檢查
    onRegisteredSW(_url, registration) {
      if (!registration) return;
      const check = () => {
        if (navigator.onLine) void registration.update().catch(() => undefined);
      };
      setInterval(check, CHECK_MS);
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') check();
      });
    },
  });
  const [warn, setWarn] = useState(false);

  if (!needRefresh) return null;

  const reload = () => {
    if (!warn && hasUnsavedEdits()) {
      setWarn(true);
      return;
    }
    // 先記下「剛按了更新」：之後打開卡住時，錯誤回報才分得出是不是更新流程造成的
    markUpdateRequested();
    void updateServiceWorker(true);
    window.setTimeout(() => void reloadWhenActivated(), RELOAD_FALLBACK_MS);
  };

  return (
    <div
      role="status"
      className="toast-motion fixed inset-x-4 bottom-[calc(var(--bottom-ui,max(env(safe-area-inset-bottom),16px))+8px)] z-40 mx-auto flex max-w-[528px] flex-col gap-2 rounded-card border border-line bg-surface p-3 shadow-sm"
    >
      <div className="flex items-center gap-3">
        <p className="m-0 flex-1 text-caption">
          {t(warn ? 'pwa.updateUnsaved' : 'pwa.updateReady')}
        </p>
        {/* 平常只有「重新整理」，不給「之後再說」；只有改到一半還沒儲存時，才留「先儲存」讓人不會丟掉內容 */}
        {warn && (
          <button
            type="button"
            className="h-11 rounded-full border-0 bg-transparent px-3 text-caption text-ink-muted"
            onClick={() => {
              setWarn(false);
              setNeedRefresh(false);
            }}
          >
            {t('pwa.saveFirst')}
          </button>
        )}
        <button type="button" className="h-11 rounded-full border-0 bg-brand px-4 text-caption font-bold text-on-brand" onClick={reload}>
          {t(warn ? 'pwa.reloadAnyway' : 'pwa.reload')}
        </button>
      </div>
    </div>
  );
}
