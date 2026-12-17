import { useState } from 'react';
import { t } from '../i18n/index.ts';
import { Sheet } from '../ui/Sheet.tsx';
import { InstallGuide } from './InstallGuide.tsx';
import { installMode, promptInstall } from './install.ts';

// 「加到主畫面」面板：iPhone 看圖文教學；Android 叫系統的安裝提示，沒有提示時看手動教學
export function InstallSheet({ onClose }: { onClose: () => void }) {
  const [mode] = useState(() => installMode());
  const [busy, setBusy] = useState(false);

  async function install(requestClose: () => void) {
    setBusy(true);
    try {
      await promptInstall();
    } finally {
      setBusy(false);
      requestClose();
    }
  }

  return (
    <Sheet label={t('onboarding.install.title')} onClose={onClose}>
      {(requestClose) => (
        <>
      <h2 className="m-0 text-card-title">{t('onboarding.install.title')}</h2>
      <p className="m-0 text-list leading-relaxed text-ink-muted">{t('onboarding.install.body')}</p>
      {(mode === 'ios' || mode === 'manual') && <InstallGuide android={mode === 'manual'} />}
      <div className="flex gap-2.5">
        <button type="button" onClick={requestClose} className="flex h-12 flex-1 items-center justify-center rounded-full border-0 bg-surface text-body text-ink">
          {t('common.close')}
        </button>
        {mode === 'prompt' && (
          <button type="button" disabled={busy} onClick={() => void install(requestClose)} className="flex h-12 flex-1 items-center justify-center rounded-full border-0 bg-brand text-body font-bold text-on-brand disabled:opacity-50">
            {t('onboarding.install.button')}
          </button>
        )}
      </div>
        </>
      )}
    </Sheet>
  );
}
