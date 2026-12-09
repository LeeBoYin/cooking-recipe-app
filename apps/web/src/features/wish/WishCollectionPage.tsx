import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router';
import { track } from '../../data/track.ts';
import { deleteWishCollection, restoreWishCollection } from '../../data/wishCollections.ts';
import { t } from '../../i18n/index.ts';
import { Button } from '../../ui/Button.tsx';
import { ListGroup, ListRow } from '../../ui/ListGroup.tsx';
import { Sheet } from '../../ui/Sheet.tsx';
import { RowsSkeleton } from '../../ui/Skeleton.tsx';
import { Tabs } from '../../ui/Tabs.tsx';
import { useWishList } from '../record/WishPick.tsx';
import { Icon } from '../shell/Icon.tsx';
import { SubPage } from '../shell/SubPage.tsx';
import { useToast } from '../shell/Toast.tsx';
import { CollectionNameDialog, PickWishesSheet, refreshCollections, useCollectionItems, useWishCollections } from './collections.tsx';
import { collectionCounts, wishesInCollection, type WishFilter } from './model.ts';
import { WishList } from './WishList.tsx';
import { WishSheet } from './WishSheet.tsx';

// 清單的頁面（17 畫面 10b）：分段切換兼篩選（預設全部、不記住），卡片和想做頁同一種
export function WishCollectionPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const queryClient = useQueryClient();
  const collections = useWishCollections();
  const items = useCollectionItems();
  const wishes = useWishList();
  const [tab, setTab] = useState<WishFilter>('all');
  const [menu, setMenu] = useState(false);
  const [picking, setPicking] = useState(false);
  const [adding, setAdding] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [confirming, setConfirming] = useState(false);

  if (collections.isError || items.isError || wishes.isError) {
    return (
      <SubPage title={t('wishCollection.section')}>
        <p role="alert" className="m-0 text-caption text-error">{t('wishCollection.loadError')}</p>
      </SubPage>
    );
  }
  if (!collections.data || !items.data || !wishes.data) {
    return (
      <SubPage srTitle={t('wishCollection.section')}>
        <RowsSkeleton />
      </SubPage>
    );
  }
  const collection = collections.data.find((c) => c.id === id);
  if (!collection) {
    return (
      <SubPage srTitle={t('wishCollection.missing')}>
        <div className="flex flex-col items-center gap-2 py-12 text-center">
          <p className="m-0 text-list text-ink">{t('wishCollection.missing')}</p>
          <Link to="/wishes" className="text-caption font-bold text-brand-text">{t('wishCollection.backToWishes')}</Link>
        </div>
      </SubPage>
    );
  }

  const inside = wishesInCollection(wishes.data, items.data, id);
  const counts = collectionCounts(inside);

  const remove = async () => {
    try {
      await deleteWishCollection(id);
      track('wish_collection.deleted');
      refreshCollections(queryClient);
      void navigate('/wishes', { replace: true });
      toast(t('wishCollection.deleted'), {
        action: {
          label: t('wish.undo'),
          onClick: () => {
            void restoreWishCollection(id)
              .then(() => refreshCollections(queryClient))
              .catch(() => toast(t('wish.error.generic')));
          },
        },
      });
    } catch {
      toast(t('wish.error.generic'));
    }
  };

  return (
    <SubPage
      title={collection.name}
      right={
        <button
          type="button"
          aria-label={t('wishCollection.more')}
          onClick={() => setMenu(true)}
          className="flex size-11 items-center justify-center rounded-card border-0 bg-transparent text-ink"
        >
          <Icon name="more" />
        </button>
      }
    >
      {inside.length === 0 ? (
        <div className="flex flex-col items-center gap-3 py-12 text-center">
          <p className="m-0 text-list text-ink-muted">{t('wishCollection.emptyBody')}</p>
          <Button variant="outline" size="md" onClick={() => setPicking(true)}>{t('wishCollection.pickMore')}</Button>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <Tabs
            variant="segmented"
            label={t('wishCollection.tabs')}
            value={tab}
            onChange={setTab}
            items={[
              { id: 'all', label: t('wishCollection.tab.all', { count: inside.length }) },
              { id: 'todo', label: t('wishCollection.tab.todo', { count: counts.open }) },
              { id: 'done', label: t('wishCollection.tab.done', { count: counts.done }) },
            ]}
          />
          <WishList filter={tab} collectionId={id} />
        </div>
      )}

      {menu && (
        <Sheet label={t('wishCollection.more')} onClose={() => setMenu(false)}>
          {(close) => (
            <ListGroup>
              <ListRow icon="check" label={t('wishCollection.pick')} onClick={() => { close(); setPicking(true); }} />
              <ListRow icon="plus" label={t('wishCollection.addWish')} onClick={() => { close(); setAdding(true); }} />
              <ListRow icon="edit" label={t('wishCollection.rename')} onClick={() => { close(); setRenaming(true); }} />
              <ListRow danger icon="trash" label={t('wishCollection.delete')} onClick={() => { close(); setConfirming(true); }} />
            </ListGroup>
          )}
        </Sheet>
      )}
      {confirming && (
        <Sheet label={t('wishCollection.delete')} onClose={() => setConfirming(false)}>
          {(close) => (
            <div className="flex flex-col gap-3">
              <p className="m-0 text-list text-ink">{t('wishCollection.deleteConfirm', { name: collection.name })}</p>
              <ListGroup>
                <ListRow danger icon="trash" label={t('wishCollection.deleteConfirm.ok')} onClick={() => { close(); void remove(); }} />
              </ListGroup>
            </div>
          )}
        </Sheet>
      )}
      {picking && <PickWishesSheet collectionId={id} items={items.data} onClose={() => setPicking(false)} />}
      {adding && <WishSheet adding collectionIds={[id]} onClose={() => setAdding(false)} />}
      {renaming && (
        <CollectionNameDialog rename={{ id, name: collection.name }} onSaved={() => undefined} onClose={() => setRenaming(false)} />
      )}
    </SubPage>
  );
}
