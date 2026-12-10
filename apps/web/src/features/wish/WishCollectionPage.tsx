import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { track } from '../../data/track.ts';
import { deleteWishCollection, restoreWishCollection } from '../../data/wishCollections.ts';
import { t } from '../../i18n/index.ts';
import { ConfirmDialog } from '../../ui/ConfirmDialog.tsx';
import { Button } from '../../ui/Button.tsx';
import { ListGroup, ListRow } from '../../ui/ListGroup.tsx';
import { Sheet } from '../../ui/Sheet.tsx';
import { RowsSkeleton } from '../../ui/Skeleton.tsx';
import { useWishList } from '../record/WishPick.tsx';
import { Icon } from '../shell/Icon.tsx';
import { SubPage } from '../shell/SubPage.tsx';
import { useToast } from '../shell/Toast.tsx';
import { CollectionNameDialog, PickWishesSheet, refreshCollections, useCollectionItems, useWishCollections } from './collections.tsx';
import { WishFilterButton, WishFilterNotice } from './filter.tsx';
import { wishesInCollection, type WishFilter } from './model.ts';
import { WishList } from './WishList.tsx';
import { WishSheet } from './WishSheet.tsx';

// 清單的頁面（17 畫面 10b）：頂端列的篩選和想做頁同一種（預設全部、不記住），卡片和想做頁同一種
export function WishCollectionPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const queryClient = useQueryClient();
  const collections = useWishCollections();
  const items = useCollectionItems();
  const wishes = useWishList();
  const [filter, setFilter] = useState<WishFilter>('all');
  const [menu, setMenu] = useState(false);
  const [picking, setPicking] = useState(false);
  const [adding, setAdding] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [confirming, setConfirming] = useState(false);

  // 剛建好的清單第一次進來，直接打開挑選面板（還沒有任何想做就不開）。
  // 記號只在這一筆瀏覽紀錄裡，用過就拿掉：重新整理、返回、再點進來都不會再跳。
  const location = useLocation();
  const justCreated = Boolean((location.state as { justCreated?: boolean } | null)?.justCreated);
  const wishCount = wishes.data?.length;
  useEffect(() => {
    if (!justCreated || wishCount === undefined) return;
    if (wishCount > 0) setPicking(true);
    void navigate(location.pathname, { replace: true, state: null });
  }, [justCreated, wishCount, location.pathname, navigate]);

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
        <div className="flex items-center">
          {inside.length > 0 && <WishFilterButton filter={filter} onChange={setFilter} />}
          <button
            type="button"
            aria-label={t('wishCollection.more')}
            onClick={() => setMenu(true)}
            className="flex size-11 items-center justify-center rounded-card border-0 bg-transparent text-ink"
          >
            <Icon name="more" />
          </button>
        </div>
      }
    >
      {inside.length === 0 ? (
        <div className="flex flex-col items-center gap-3 py-12 text-center">
          <p className="m-0 text-list text-ink-muted">{t('wishCollection.emptyBody')}</p>
          <Button variant="outline" size="md" onClick={() => setPicking(true)}>{t('wishCollection.pickMore')}</Button>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <WishFilterNotice filter={filter} onChange={setFilter} />
          <WishList filter={filter} collectionId={id} />
        </div>
      )}

      {menu && (
        <Sheet label={t('wishCollection.more')} onClose={() => setMenu(false)}>
          {(close) => (
            <ListGroup>
              <ListRow icon="check" label={t('wishCollection.pick', { name: collection.name })} onClick={() => { close(); setPicking(true); }} />
              <ListRow icon="plus" label={t('wishCollection.addWish')} onClick={() => { close(); setAdding(true); }} />
              <ListRow icon="edit" label={t('wishCollection.rename')} onClick={() => { close(); setRenaming(true); }} />
              <ListRow danger icon="trash" label={t('wishCollection.delete')} onClick={() => { close(); setConfirming(true); }} />
            </ListGroup>
          )}
        </Sheet>
      )}
      {confirming && (
        <ConfirmDialog
          title={t('wishCollection.deleteTitle', { name: collection.name })}
          body={t('wishCollection.deleteWarn')}
          cancelLabel={t('common.cancel')}
          confirmLabel={t('wishCollection.deleteOk')}
          onConfirm={(close) => { close(); void remove(); }}
          onClose={() => setConfirming(false)}
        />
      )}
      {picking && <PickWishesSheet collectionId={id} name={collection.name} items={items.data} onClose={() => setPicking(false)} />}
      {adding && <WishSheet adding collectionIds={[id]} onClose={() => setAdding(false)} />}
      {renaming && (
        <CollectionNameDialog rename={{ id, name: collection.name }} onSaved={() => undefined} onClose={() => setRenaming(false)} />
      )}
    </SubPage>
  );
}
