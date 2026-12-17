import { useQuery } from '@tanstack/react-query';
import { listSharedDishes, SHARED_PREVIEW } from '../../data/person.ts';
import { t } from '../../i18n/index.ts';
import { useScreenReady } from '../../perf/marks.ts';
import { SeeAllLink } from '../../ui/SeeAllLink.tsx';
import { RowsSkeleton } from '../../ui/Skeleton.tsx';
import { EmptyState } from '../shell/EmptyState.tsx';
import { SpoonsIllustration } from '../shell/illustrations/index.tsx';
import { SharedCards } from './SharedDishCard.tsx';
import { SHARED_GROUPS } from './sharedGroups.ts';

// 11c「我們之間」（02 I）：最多四組，一路往下捲，沒有切換或篩選；每組露最新 3 道，超過才有「看全部」。不顯示數字
export function SharedDishes({ userId, name, personAt }: { userId: string; name: string; personAt: number }) {
  // 'published-cooks' 開頭：發紀錄、「我也想做」之後既有的 invalidate 會一起讓這份清單重讀
  const dishes = useQuery({ queryKey: ['published-cooks', 'shared-dishes', userId], queryFn: () => listSharedDishes(userId) });
  useScreenReady('person', !!dishes.data, personAt, dishes.dataUpdatedAt);
  if (!dishes.data) {
    return dishes.isError ? <p role="alert" className="m-0 text-caption text-error">{t('person.loadError')}</p> : <RowsSkeleton />;
  }
  if (dishes.data.length === 0) return <EmptyState compact illustration={<SpoonsIllustration />} body={t('person.empty.us')} />;
  return (
    <div className="flex flex-col gap-6 pt-2">
      {SHARED_GROUPS.map((group) => {
        const rows = dishes.data.filter((d) => d.kind === group.kind);
        if (rows.length === 0) return null;
        return (
          <section key={group.kind} className="flex flex-col gap-2">
            <div>
              <div className="flex items-center justify-between gap-2">
                <h2 className="m-0 text-caption font-bold">{t(group.title)}</h2>
                {rows.length > SHARED_PREVIEW && (
                  <SeeAllLink
                    to={`/people/${userId}/us/${group.kind}`}
                    text={t('person.us.seeAll')}
                    label={t('person.us.seeAllOf', { group: t(group.title) })}
                  />
                )}
              </div>
              <p className="m-0 text-tab text-ink-muted">{t(group.hint)}</p>
            </div>
            <SharedCards dishes={rows.slice(0, SHARED_PREVIEW)} name={name} />
          </section>
        );
      })}
    </div>
  );
}
