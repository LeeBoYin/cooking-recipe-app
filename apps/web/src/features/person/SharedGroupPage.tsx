import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Navigate, useParams } from 'react-router';
import { useSession } from '../../data/auth.ts';
import { getPersonPage, loadSharedGroup, type SharedCursor } from '../../data/person.ts';
import { t } from '../../i18n/index.ts';
import { LoadMore } from '../../ui/LoadMore.tsx';
import { RowsSkeleton } from '../../ui/Skeleton.tsx';
import { EmptyState } from '../shell/EmptyState.tsx';
import { ClocheIllustration, SpoonsIllustration } from '../shell/illustrations/index.tsx';
import { SubPage } from '../shell/SubPage.tsx';
import { personKey } from './PersonPage.tsx';
import { SharedCards } from './SharedDishCard.tsx';
import { SHARED_GROUPS } from './sharedGroups.ts';

// 11d 我們之間的一組 /people/:id/us/:kind（02 I）。從「看全部」進來
export function SharedGroupPage() {
  const { id = '', kind = '' } = useParams();
  const me = useSession()?.user.id;
  const group = SHARED_GROUPS.find((g) => g.kind === kind);
  if (id === me) return <Navigate to="/me" replace />;
  if (!group) return <Navigate to={`/people/${id}?tab=us`} replace />;
  return <Group key={`${id}/${group.kind}`} userId={id} group={group} />;
}

function Group({ userId, group }: { userId: string; group: (typeof SHARED_GROUPS)[number] }) {
  const person = useQuery({ queryKey: personKey(userId), queryFn: () => getPersonPage(userId) });
  // 和朋友的頁面那一份同一個開頭：發紀錄、「我也想做」之後一起重讀
  const dishes = useInfiniteQuery({
    queryKey: ['published-cooks', 'shared-dishes', userId, group.kind],
    initialPageParam: null as SharedCursor | null,
    queryFn: ({ pageParam }) => loadSharedGroup(userId, group.kind, pageParam),
    getNextPageParam: (last) => last.next,
    enabled: Boolean(person.data),
  });
  const items = dishes.data?.pages.flatMap((p) => p.items);

  // 打不開（不是好友、封鎖、帳號停用）：和朋友的頁面同一句
  if (person.data === null) {
    return (
      <SubPage srTitle={t(group.title)}>
        <EmptyState compact illustration={<ClocheIllustration />} body={t('person.unavailable')} />
      </SubPage>
    );
  }
  // 標題帶朋友的暱稱，看得出是和誰；暱稱還沒讀到時先只給讀屏軟體
  return (
    <SubPage title={person.data ? t(group.pageTitle, { name: person.data.displayName }) : undefined} srTitle={t(group.title)}>
      <p className="m-0 pb-3 text-tab text-ink-muted">{t(group.hint)}</p>
      {!person.data || !items ? (
        person.isError || dishes.isError ? (
          <p role="alert" className="m-0 text-caption text-error">{t('person.loadError')}</p>
        ) : (
          <RowsSkeleton />
        )
      ) : items.length === 0 ? (
        <EmptyState compact illustration={<SpoonsIllustration />} body={t('person.empty.us')} />
      ) : (
        <div className="flex flex-col gap-2">
          <SharedCards dishes={items} name={person.data.displayName} />
          <LoadMore query={dishes} />
        </div>
      )}
    </SubPage>
  );
}
