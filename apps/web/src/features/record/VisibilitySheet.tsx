import type { Visibility } from '../../data/cooks.ts';
import { t } from '../../i18n/index.ts';
import { ListGroup, ListRow } from '../../ui/ListGroup.tsx';
import { Sheet } from '../../ui/Sheet.tsx';

export function VisibilitySheet({ value, onPick, onClose }: { value: Visibility; onPick: (v: Visibility) => void; onClose: () => void }) {
  return (
    <Sheet label={t('record.visibility.title')} onClose={onClose}>
      {(close) => (
        <div className="flex flex-col gap-3">
          <h2 className="m-0 text-card-title font-bold">{t('record.visibility.title')}</h2>
          <ListGroup>
            {(['friends', 'private'] as const).map((v) => (
              <ListRow key={v} label={t(`record.write.visibility.${v}`)} icon={v === 'friends' ? 'people' : 'lock'} onClick={() => { onPick(v); close(); }}>
                {value === v && <span aria-hidden className="text-brand-text">✓</span>}
              </ListRow>
            ))}
          </ListGroup>
        </div>
      )}
    </Sheet>
  );
}
