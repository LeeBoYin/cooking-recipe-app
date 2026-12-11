import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Navigate, useNavigate, useParams, useSearchParams } from 'react-router';
import { getIdentityName } from '../../data/account.ts';
import { useSession } from '../../data/auth.ts';
import type { FeedCursor } from '../../data/feed.ts';
import { useAvatar } from '../../data/hooks.ts';
import { getPersonPage, listPersonDishes, loadPersonWishes, type PersonProfile } from '../../data/person.ts';
import { t } from '../../i18n/index.ts';
import { LoadMore } from '../../ui/LoadMore.tsx';
import { DishGridSkeleton, FEED_ITEM, FeedSkeleton, MeSkeleton } from '../../ui/Skeleton.tsx';
import { Tabs } from '../../ui/Tabs.tsx';
import { PersonWishCard } from '../feed/FeedCards.tsx';
import { PersonCard } from '../friends/PersonCard.tsx';
import { PersonSheet } from '../friends/PersonSheet.tsx';
import { Avatar } from '../me/Avatar.tsx';
import { DishGrid } from '../mine/MyDishes.tsx';
import { EmptyState } from '../shell/EmptyState.tsx';
import { Icon } from '../shell/Icon.tsx';
import { useNavHidden } from '../shell/navVisibility.ts';
import { TopBar } from '../shell/SubPage.tsx';

type Section = 'cooks' | 'wishes' | 'us';

export const personKey = (userId: string) => ['person', userId] as const;

// 11c 朋友的頁面 /people/:id（02 I）。點到自己到「我」分頁
export function PersonPage() {
  const { id = '' } = useParams();
  const me = useSession()?.user.id;
  if (id === me) return <Navigate to="/me" replace />;
  return <Person key={id} userId={id} />;
}

function Person({ userId }: { userId: string }) {
  const person = useQuery({ queryKey: personKey(userId), queryFn: () => getPersonPage(userId) });

  if (person.data === null) return <Unavailable userId={userId} />;
  if (!person.data) {
    return (
      <section>
        <TopBar />
        {person.isError ? <p role="alert" className="m-0 text-caption text-error">{t('person.loadError')}</p> : <MeSkeleton />}
      </section>
    );
  }
  return <Profile userId={userId} person={person.data} />;
}

function Profile({ userId, person }: { userId: string; person: PersonProfile }) {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab');
  const section: Section = tab === 'wishes' || tab === 'us' ? tab : 'cooks';
  // 選哪一段記在網址（取代目前這一筆歷史），從內頁返回才會回到原本那一段
  const setSection = (s: Section) => setParams(s === 'cooks' ? {} : { tab: s }, { replace: true });
  const avatar = useAvatar(userId);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const hidden = useNavHidden();
  const [menu, setMenu] = useState(false);
  const name = person.displayName;

  return (
    <section className="flex flex-col">
      <TopBar
        srTitle={name}
        right={
          <button
            type="button"
            aria-label={t('friends.more', { name })}
            onClick={() => setMenu(true)}
            className="grid size-11 place-items-center border-0 bg-transparent text-ink"
          >
            <Icon name="more" size={22} />
          </button>
        }
      />
      <div className="flex items-center gap-3.5 pb-2">
        <Avatar photo={avatar.data} name={name} />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <b className="truncate text-bar">{name}</b>
          {person.bio && <span className="line-clamp-2 break-words text-caption text-ink-muted">{person.bio}</span>}
        </div>
      </div>
      {/* 貼在頂端列下面；頂端列收起時往上移到狀態列下面（64px 是頂端列的高度）。
          底色接著上面那一段往下淡出：頂端列的底部是 70%，狀態列是不透明，兩種狀態都沒有顏色分界 */}
      <div
        className={`sticky-motion sticky z-10 -mx-4 px-4 py-2 ${
          hidden
            ? 'top-[env(safe-area-inset-top)] bg-[linear-gradient(to_bottom,var(--color-bg),transparent)]'
            : 'top-[calc(env(safe-area-inset-top)+64px)] bg-[linear-gradient(to_bottom,color-mix(in_srgb,var(--color-bg)_70%,transparent),transparent)]'
        }`}
      >
        <Tabs
          variant="segmented"
          size="sm"
          translucent
          label={t('person.tabs.label')}
          value={section}
          onChange={setSection}
          items={[
            { id: 'cooks', label: t('person.tab.cooks'), icon: 'recipes' },
            { id: 'wishes', label: t('person.tab.wishes'), icon: 'bulb' },
            { id: 'us', label: t('person.tab.us'), icon: 'people' },
          ]}
        />
      </div>
      <div aria-hidden className="pointer-events-none fixed inset-x-0 top-0 z-20 h-[env(safe-area-inset-top)] bg-bg" />
      <div className="pt-2">
        {section === 'cooks' ? (
          <Cooks userId={userId} name={name} />
        ) : section === 'wishes' ? (
          <Wishes userId={userId} name={name} />
        ) : (
          // 內容在 2-40
          <EmptyState compact body={t('person.empty.us')} />
        )}
      </div>
      {menu && (
        <PersonSheet
          userId={userId}
          name={name}
          kind="friend"
          muted={person.muted}
          onChanged={(action) => {
            if (action === 'mute') {
              void queryClient.invalidateQueries({ queryKey: personKey(userId) });
              return;
            }
            // 移除或封鎖完回上一頁；動態上他的東西也要跟著不見
            void queryClient.invalidateQueries({ queryKey: ['published-cooks'] });
            void navigate(-1);
            queryClient.removeQueries({ queryKey: personKey(userId) });
          }}
          onClose={() => setMenu(false)}
        />
      )}
    </section>
  );
}

function Cooks({ userId, name }: { userId: string; name: string }) {
  const dishes = useQuery({ queryKey: ['person-dishes', userId], queryFn: () => listPersonDishes(userId) });
  if (dishes.isError) return <p role="alert" className="m-0 text-caption text-error">{t('person.loadError')}</p>;
  if (!dishes.data) return <DishGridSkeleton />;
  if (dishes.data.length === 0) return <EmptyState compact body={t('person.empty.cooks', { name })} />;
  return <DishGrid dishes={dishes.data} />;
}

function Wishes({ userId, name }: { userId: string; name: string }) {
  // 'published-cooks' 開頭：「我也想做」之後既有的 invalidate 會一起讓這份清單重讀
  const wishes = useInfiniteQuery({
    queryKey: ['published-cooks', 'person-wishes', userId],
    initialPageParam: null as FeedCursor | null,
    queryFn: ({ pageParam }) => loadPersonWishes(userId, pageParam),
    getNextPageParam: (last) => last.next,
  });
  if (!wishes.data) {
    return wishes.isError ? <p role="alert" className="m-0 text-caption text-error">{t('person.loadError')}</p> : <FeedSkeleton />;
  }
  const items = wishes.data.pages.flatMap((p) => p.items);
  if (items.length === 0) return <EmptyState compact body={t('person.empty.wishes', { name })} />;
  return (
    <div className="flex flex-col gap-6 pt-2">
      <ul className="m-0 flex list-none flex-col p-0">
        {items.map((item) => (
          <li key={item.postId} className={FEED_ITEM}>
            <PersonWishCard item={item} />
          </li>
        ))}
      </ul>
      <LoadMore query={wishes} />
    </div>
  );
}

// 打不開（不是好友、封鎖、帳號停用）：看得到身分的人（朋友的朋友）改開個人小卡，其他只說看不到
function Unavailable({ userId }: { userId: string }) {
  const name = useQuery({ queryKey: ['identity-name', userId], queryFn: () => getIdentityName(userId), retry: false });
  const [closed, setClosed] = useState(false);
  return (
    <section>
      <TopBar />
      <EmptyState compact body={t('person.unavailable')} />
      {name.data && !closed && <PersonCard userId={userId} name={name.data} onClose={() => setClosed(true)} />}
    </section>
  );
}
