import { useState } from 'react';
import { t } from '../../i18n/index.ts';
import { ListGroup, ListRow } from '../../ui/ListGroup.tsx';
import { Sheet } from '../../ui/Sheet.tsx';
import { Icon } from '../shell/Icon.tsx';
import { TabHeaderButton } from '../shell/TabHeader.tsx';
import type { WishFilter } from './model.ts';

// 想做的篩選：想做頁和清單頁共用（17 畫面 10、10b）
const FILTERS: WishFilter[] = ['all', 'todo', 'done'];

// 頂端列的篩選按鈕與它的底部面板；不是「全部」時按鈕上有小點
export function WishFilterButton({ filter, onChange }: { filter: WishFilter; onChange: (f: WishFilter) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <span className="relative">
        <TabHeaderButton label={t('wish.filter.button')} icon="filter" onClick={() => setOpen(true)} />
        {filter !== 'all' && <span aria-hidden className="pointer-events-none absolute top-2.5 right-2.5 size-2 rounded-full bg-brand" />}
      </span>
      {open && (
        <Sheet label={t('wish.filter.button')} onClose={() => setOpen(false)}>
          {(close) => (
            <ListGroup>
              {FILTERS.map((f) => (
                <ListRow key={f} label={t(`wish.filter.${f}`)} onClick={() => { onChange(f); close(); }}>
                  {filter === f && <Icon name="check" size={20} className="text-brand-text" />}
                </ListRow>
              ))}
            </ListGroup>
          )}
        </Sheet>
      )}
    </>
  );
}

// 篩選中時清單上方的說明與「顯示全部」
export function WishFilterNotice({ filter, onChange }: { filter: WishFilter; onChange: (f: WishFilter) => void }) {
  if (filter === 'all') return null;
  return (
    <div className="flex items-center justify-between gap-2 text-caption text-ink-muted">
      <span>{t(filter === 'todo' ? 'wish.filter.onlyTodo' : 'wish.filter.onlyDone')}</span>
      <button type="button" onClick={() => onChange('all')} className="min-h-11 border-0 bg-transparent p-0 font-[inherit] text-caption font-bold text-brand-text">
        {t('wish.filter.showAll')}
      </button>
    </div>
  );
}
