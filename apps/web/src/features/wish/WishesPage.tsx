import { useState } from 'react';
import { t } from '../../i18n/index.ts';
import { TabHeader, TabHeaderButton } from '../shell/TabHeader.tsx';
import { WishList } from './WishList.tsx';
import { WishFilterButton, WishFilterNotice } from './filter.tsx';
import { CollectionNameDialog, CollectionShelf, useWishCollections } from './collections.tsx';
import { useNavigate } from 'react-router';
import { WishSheet } from './WishSheet.tsx';
import { readWishFilter, writeWishFilter, type WishFilter } from './model.ts';

// 「想做」分頁：自己收進來的想做（階段二起也收藏朋友分享的想做）；頂端右上是篩選、新清單與「＋」。
// 篩選只是畫面偏好，記在手機；不是「全部」時，篩選按鈕上有小點、清單上方有一行說明。
export function WishesPage() {
  const [adding, setAdding] = useState(false);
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
        <WishFilterButton filter={filter} onChange={setFilter} />
        <TabHeaderButton label={t('wishCollection.new')} icon="listAdd" onClick={() => setCreating(true)} />
        <TabHeaderButton label={t('add.wish')} icon="plus" onClick={() => setAdding(true)} />
      </TabHeader>
      {hasCollections && collections.data && (
        <>
          <CollectionShelf collections={collections.data} />
          <h2 className="m-0 mt-3 text-caption font-bold text-ink">{t('wishCollection.all')}</h2>
        </>
      )}
      <WishFilterNotice filter={filter} onChange={setFilter} />
      <WishList filter={filter} />
      {adding && <WishSheet adding onClose={() => setAdding(false)} />}
      {creating && (
        <CollectionNameDialog
          entry="header"
          onSaved={(id) => void navigate(`/wishes/collections/${id}`, { state: { justCreated: true } })}
          onClose={() => setCreating(false)}
        />
      )}
    </section>
  );
}
