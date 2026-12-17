import { useNavigate } from 'react-router';
import { useMySettings, useUpdateSettings } from '../../data/hooks.ts';
import { track } from '../../data/track.ts';
import { t } from '../../i18n/index.ts';
import { Button } from '../../ui/Button.tsx';
import { NotifyKinds, type NotifyMap } from './NotifyKinds.tsx';

// 在小卡上開好推播之後：一行「好了」，下面直接列分類，不用再跑去設定頁
export function PushDone({ onCollapse }: { onCollapse: () => void }) {
  const navigate = useNavigate();
  const settings = useMySettings();
  const update = useUpdateSettings();
  return (
    <>
      <p role="status" className="m-0 text-body font-bold text-ink">{t('push.done.title')}</p>
      {settings.data && (
        <div className="mt-1 flex flex-col">
          <NotifyKinds
            notify={settings.data.notify as NotifyMap}
            onChange={(next) => {
              update.mutate({ notify: next });
              track('settings.changed', { key: 'notify' });
            }}
          />
        </div>
      )}
      {update.isError && <p role="alert" className="m-0 text-caption text-error">{t('settings.saveError')}</p>}
      <div className="mt-2 flex items-center justify-between gap-2">
        <Button variant="text" onClick={() => void navigate('/settings', { state: { notifyOpen: true } })}>
          {t('push.done.settings')}
        </Button>
        <Button variant="muted" onClick={onCollapse}>{t('push.done.collapse')}</Button>
      </div>
    </>
  );
}
