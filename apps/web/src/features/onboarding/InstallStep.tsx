import { useEffect, useState } from 'react';
import { t } from '../../i18n/index.ts';
import { InstallGuide } from '../../pwa/InstallGuide.tsx';
import { installMode, promptInstall, type InstallMode } from '../../pwa/install.ts';

// ② 安裝到主畫面（12 ②）：iPhone 圖文教學、Android 系統的安裝提示（沒有提示時手動教學）；電腦或已經從主畫面打開就跳過。
// onDone：做完這一步（記成已完成；按「之後再說」帶 skip，只影響產品事件）；onAutoSkip：這一步用不到，直接往下，不記。
export function InstallStep({ onDone, onAutoSkip }: { onDone: (action: 'complete' | 'skip') => void; onAutoSkip: () => void }) {
  // 進到這一步時決定一次；Android 的安裝提示事件在進入這步之前就已經接住了
  const [mode] = useState<InstallMode>(() => installMode());
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!mode) onAutoSkip();
  }, [mode, onAutoSkip]);
  if (!mode) return null;

  const install = async () => {
    setBusy(true);
    try {
      await promptInstall();
    } finally {
      setBusy(false);
      onDone('complete');
    }
  };

  return (
    <div className="flex flex-1 flex-col gap-4">
      <h1 className="m-0 pt-4 text-title leading-[1.4]">{t('onboarding.install.title')}</h1>
      <p className="m-0 text-list leading-relaxed text-ink-muted">{t('onboarding.install.body')}</p>
      {mode !== 'prompt' && <InstallGuide />}
      <div className="mt-auto flex flex-col gap-1">
        <button
          type="button"
          disabled={busy}
          onClick={() => (mode === 'prompt' ? void install() : onDone('complete'))}
          className="h-12 rounded-full border-0 bg-brand font-[inherit] text-body font-bold text-on-brand disabled:opacity-50"
        >
          {t(mode === 'prompt' ? 'onboarding.install.button' : 'onboarding.install.added')}
        </button>
        <button type="button" disabled={busy} onClick={() => onDone('skip')} className="h-11 border-0 bg-transparent font-[inherit] text-list text-ink-muted">
          {t('onboarding.install.later')}
        </button>
      </div>
    </div>
  );
}
