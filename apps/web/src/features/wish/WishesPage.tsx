import { useState } from 'react';
import { t } from '../../i18n/index.ts';
import { TabHeader, TabHeaderButton } from '../shell/TabHeader.tsx';
import { WishList } from './WishList.tsx';
import { CollectionNameDialog, CollectionShelf, useWishCollections } from './collections.tsx';
import { useNavigate } from 'react-router';
import { WishSheet } from './WishSheet.tsx';

// 「想做」分頁：自己收進來的想做（階段二起也收藏朋友分享的想做）；頂端右上是新清單與「＋」。
// 想做分成「還沒做」與「做過了」兩段（做過了只露最近幾筆）。
export function WishesPage() {
  const [adding, setAdding] = useState(false);
  const [creating, setCreating] = useState(false);
  const navigate = useNavigate();
  const collections = useWishCollections();
  const hasCollections = (collections.data?.length ?? 0) > 0;
  return (
    <section className="flex flex-col gap-3.5">
      <TabHeader title={t('tab.wish')}>
        <TabHeaderButton label={t('wishCollection.new')} icon="listAdd" onClick={() => setCreating(true)} />
        <TabHeaderButton label={t('add.wish')} icon="plus" onClick={() => setAdding(true)} />
      </TabHeader>
      {hasCollections && collections.data && <CollectionShelf collections={collections.data} />}
      <WishList headed={hasCollections} />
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
