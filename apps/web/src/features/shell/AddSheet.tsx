import { t } from '../../i18n/index.ts';
import { ListGroup, ListRow } from '../../ui/ListGroup.tsx';
import { Sheet } from '../../ui/Sheet.tsx';

// 「＋」打開的面板：發一筆紀錄、收進想做。兩個功能還沒做，先停用並說明（02 資訊架構）。
export function AddSheet({ onClose }: { onClose: () => void }) {
  return (
    <Sheet label={t('add.title')} onClose={onClose}>
      <h2 className="m-0 text-card-title font-bold">{t('add.title')}</h2>
      <ListGroup>
        <ListRow label={t('add.record')} icon="camera" value={t('add.soon')} />
        <ListRow label={t('add.wish')} icon="bulb" value={t('add.soon')} />
      </ListGroup>
    </Sheet>
  );
}
