import { useState } from 'react';
import { useNavigate } from 'react-router';
import { t } from '../../i18n/index.ts';
import { DishGridSkeleton } from '../../ui/Skeleton.tsx';
import { Icon } from '../shell/Icon.tsx';
import { SubPage } from '../shell/SubPage.tsx';
import { CollectionGrid, CollectionNameDialog, useWishCollections } from './collections.tsx';

// 清單的列表（17 畫面 10f）：想做頁只露前幾個清單，這裡列全部
export function WishCollectionsPage() {
  const navigate = useNavigate();
  const collections = useWishCollections();
  const [creating, setCreating] = useState(false);
  return (
    <SubPage
      title={t('wishCollection.section')}
      right={
        <button
          type="button"
          aria-label={t('wishCollection.new')}
          onClick={() => setCreating(true)}
          className="flex size-11 items-center justify-center rounded-card border-0 bg-transparent text-ink"
        >
          <Icon name="listAdd" />
        </button>
      }
    >
      {collections.isError ? (
        <p role="alert" className="m-0 text-caption text-error">{t('wishCollection.loadError')}</p>
      ) : !collections.data ? (
        <DishGridSkeleton count={4} />
      ) : collections.data.length === 0 ? (
        <p className="m-0 py-10 text-center text-list text-ink-muted">{t('wishCollection.none')}</p>
      ) : (
        <CollectionGrid collections={collections.data} />
      )}
      {creating && (
        <CollectionNameDialog
          entry="header"
          onSaved={(id) => void navigate(`/wishes/collections/${id}`, { state: { justCreated: true } })}
          onClose={() => setCreating(false)}
        />
      )}
    </SubPage>
  );
}
