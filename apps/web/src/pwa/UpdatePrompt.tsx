import { useEffect, useState } from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { t } from '../i18n/index.ts';
import {
  SETTLE_MS,
  applyUpdate,
  canAutoUpdate,
  clearUpdateSince,
  reloadIntoNew,
  shouldPrompt,
  updateReady,
  useAppUpdate,
} from './appUpdate.ts';
import { hasUnsavedEdits } from './unsaved.ts';

const CHECK_MS = 60 * 60 * 1000;

// 換新版（04 ADR-09）：新版在背景下載好，離開 5 分鐘以上再回來時自動換，平常不顯示任何東西。
// 等了 24 小時還沒換到才顯示提示，只有「重新整理」一個按鈕，不能略過。放在畫面下方、和提示（Toast）同一個位置：在底部分頁列或動作列上方 8px，導覽收起時跟著往下移（--bottom-ui，見 bottomUi.ts）；
// 提示出現時蓋在它上面幾秒，之後又看得到。
// 改到一半（還沒儲存）時，按「重新整理」先提醒，不直接重載；那時才有「先儲存」可以回去存。
export function UpdatePrompt() {
  const {
    needRefresh: [needRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onNeedReload: reloadIntoNew,
    // 久沒重新載入的 App（手機常常整天開著）也要能發現新版：每小時檢查一次，回到前景時也檢查
    onRegisteredSW(_url, registration) {
      if (!registration) return;
      if (!registration.waiting) clearUpdateSince();
      const check = () => {
        if (navigator.onLine) void registration.update().catch(() => undefined);
      };
      setInterval(check, CHECK_MS);
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') check();
      });
    },
  });
  const update = useAppUpdate();
  const [now, setNow] = useState(() => Date.now());
  const [warn, setWarn] = useState(false);
  // 按了「先儲存」：先收起來，下次回到前景或下一次檢查再出現
  const [snoozed, setSnoozed] = useState(false);

  useEffect(() => {
    if (needRefresh) updateReady(() => void updateServiceWorker(true));
  }, [needRefresh, updateServiceWorker]);

  useEffect(() => {
    let hiddenAt: number | null = null;
    let settle: number | undefined;
    const refresh = () => {
      setNow(Date.now());
      setSnoozed(false);
    };
    const onVisibility = () => {
      window.clearTimeout(settle);
      if (document.visibilityState === 'hidden') {
        hiddenAt = Date.now();
        return;
      }
      const awayMs = hiddenAt === null ? 0 : Date.now() - hiddenAt;
      hiddenAt = null;
      if (!canAutoUpdate(awayMs)) {
        refresh();
        return;
      }
      settle = window.setTimeout(() => {
        if (canAutoUpdate(awayMs)) applyUpdate();
        else refresh();
      }, SETTLE_MS);
    };
    document.addEventListener('visibilitychange', onVisibility);
    const timer = window.setInterval(refresh, CHECK_MS);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.clearTimeout(settle);
      window.clearInterval(timer);
    };
  }, []);

  if (snoozed || !shouldPrompt(update, now)) return null;

  const reload = () => {
    if (!warn && hasUnsavedEdits()) {
      setWarn(true);
      return;
    }
    applyUpdate({ force: true });
  };

  return (
    <div
      role="status"
      className="toast-motion fixed inset-x-8 bottom-[calc(var(--bottom-ui,max(env(safe-area-inset-bottom),16px))+8px)] z-40 mx-auto flex max-w-[528px] flex-col gap-2 rounded-card border border-line bg-surface p-3 shadow-sm"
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
              setSnoozed(true);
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
