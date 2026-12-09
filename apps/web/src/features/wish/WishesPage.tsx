import { useState } from 'react';
import { t } from '../../i18n/index.ts';
import { Sheet } from '../../ui/Sheet.tsx';
import { ListGroup, ListRow } from '../../ui/ListGroup.tsx';
import { Icon } from '../shell/Icon.tsx';
import { TabHeader, TabHeaderButton } from '../shell/TabHeader.tsx';
import { WishList } from './WishList.tsx';
import { CollectionNameDialog, CollectionShelf, useWishCollections } from './collections.tsx';
import { useNavigate } from 'react-router';
import { WishSheet } from './WishSheet.tsx';
import { readWishFilter, writeWishFilter, type WishFilter } from './model.ts';

const FILTERS: WishFilter[] = ['all', 'todo', 'done'];

// 「想做」分頁：自己收進來的想做（階段二起也收藏朋友分享的想做）；頂端右上是篩選與「＋」。
// 篩選只是畫面偏好，記在手機；不是「全部」時，篩選按鈕上有小點、清單上方有一行說明。
export function WishesPage() {
  const [adding, setAdding] = useState(false);
  const [filtering, setFiltering] = useState(false);
  const [creating, setCreating] = useState(false);
  const navigate = useNavigate();
  const collections = useWishCollections();
  const hasCollections = (collections.data?.length ?? 0) > 0;
  const [filter, setFilterState] = useState<WishFilter>(readWishFilter);
  const setFilter = (f: WishFilter) => {
    writeWishFilter(f);
    setFilterState(f);
  };
  return (
    <section className="flex flex-col gap-3.5">
      <TabHeader title={t('tab.wish')}>
        <TabHeaderButton label={t('wishCollection.new')} icon="listAdd" onClick={() => setCreating(true)} />
        <span className="relative">
          <TabHeaderButton label={t('wish.filter.button')} icon="filter" onClick={() => setFiltering(true)} />
          {filter !== 'all' && <span aria-hidden className="pointer-events-none absolute top-2.5 right-2.5 size-2 rounded-full bg-brand" />}
        </span>
        <TabHeaderButton label={t('add.wish')} icon="plus" onClick={() => setAdding(true)} />
      </TabHeader>
      {hasCollections && collections.data && (
        <>
          <CollectionShelf collections={collections.data} />
          <h2 className="m-0 mt-3 text-caption font-bold text-ink">{t('wishCollection.all')}</h2>
        </>
      )}
      {filter !== 'all' && (
        <div className="flex items-center justify-between gap-2 text-caption text-ink-muted">
          <span>{t(filter === 'todo' ? 'wish.filter.onlyTodo' : 'wish.filter.onlyDone')}</span>
          <button type="button" onClick={() => setFilter('all')} className="min-h-11 border-0 bg-transparent p-0 font-[inherit] text-caption font-bold text-brand-text">
            {t('wish.filter.showAll')}
          </button>
        </div>
      )}
      <WishList filter={filter} />
      {adding && <WishSheet adding onClose={() => setAdding(false)} />}
      {creating && (
        <CollectionNameDialog
          entry="header"
          onSaved={(id) => void navigate(`/wishes/collections/${id}`)}
          onClose={() => setCreating(false)}
        />
      )}
      {filtering && (
        <Sheet label={t('wish.filter.button')} onClose={() => setFiltering(false)}>
          {(close) => (
            <ListGroup>
              {FILTERS.map((f) => (
                <ListRow key={f} label={t(`wish.filter.${f}`)} onClick={() => { setFilter(f); close(); }}>
                  {filter === f && <Icon name="check" size={20} className="text-brand-text" />}
                </ListRow>
              ))}
            </ListGroup>
          )}
        </Sheet>
      )}
    </section>
  );
}
