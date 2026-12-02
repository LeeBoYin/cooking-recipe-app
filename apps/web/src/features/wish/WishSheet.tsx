import { t } from '../../i18n/index.ts';
import { Sheet } from '../../ui/Sheet.tsx';
import { WishForm } from './WishForm.tsx';

// 收進想做的面板（17 畫面 3）：從下方滑出，裡面是 WishForm
export function WishSheet({ onClose }: { onClose: () => void }) {
  return (
    <Sheet label={t('wish.sheet.title')} onClose={onClose} size="tall">
      {(close) => (
        <div className="flex flex-col gap-3">
          <h2 className="m-0 text-card-title font-bold">{t('wish.sheet.title')}</h2>
          <WishForm onSaved={close} />
        </div>
      )}
    </Sheet>
  );
}
