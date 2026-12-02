import { t } from '../../i18n/index.ts';
import { Button } from '../../ui/Button.tsx';
import { BottomActionBar } from '../shell/BottomActionBar.tsx';
import { Icon } from '../shell/Icon.tsx';
import { TopBar } from '../shell/SubPage.tsx';

// 5a-0 還沒選照片：在系統的照片選擇器按了取消時看到（17 第四節）
export function EmptyPick({ onPick, onBack }: { onPick: () => void; onBack?: () => void }) {
  return (
    <section>
      <TopBar srTitle={t('record.empty.title')} onBack={onBack} />
      <div className="flex flex-col items-center gap-2 px-6 pt-24 text-center">
        <Icon name="camera" size={48} className="text-ink-muted" />
        <h2 className="m-0 text-card-title font-bold">{t('record.empty.title')}</h2>
        <p className="m-0 text-caption text-ink-muted">{t('record.empty.hint')}</p>
      </div>
      <BottomActionBar primary={<Button onClick={onPick}>{t('record.pick')}</Button>} />
    </section>
  );
}
