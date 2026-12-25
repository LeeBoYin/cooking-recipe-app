import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type RefObject } from 'react';
import { Navigate, useNavigate, useParams, useSearchParams } from 'react-router';
import { getIdentityName } from '../../data/account.ts';
import { useSession } from '../../data/auth.ts';
import type { FeedCursor } from '../../data/feed.ts';
import { useAvatar } from '../../data/hooks.ts';
import { getPersonPage, listPersonDishes, loadPersonWishes, type PersonProfile } from '../../data/person.ts';
import { t } from '../../i18n/index.ts';
import { useScreenReady } from '../../perf/marks.ts';
import { LoadMore } from '../../ui/LoadMore.tsx';
import { DishGridSkeleton, FEED_ITEM, FeedSkeleton, MeSkeleton, WallSkeleton } from '../../ui/Skeleton.tsx';
import { IconTabs, Tabs } from '../../ui/Tabs.tsx';
import { PersonWishCard } from '../feed/FeedCards.tsx';
import { PersonCard } from '../friends/PersonCard.tsx';
import { PersonSheet } from '../friends/PersonSheet.tsx';
import { Avatar } from '../me/Avatar.tsx';
import { useAvatarViewer } from '../me/useAvatarViewer.tsx';
import { CookWallGrid } from '../mine/CookWall.tsx';
import { DishGrid } from '../mine/MyDishes.tsx';
import { usePublishedCooks } from '../mine/PublishedCooks.tsx';
import { useBottomUi } from '../shell/bottomUi.ts';
import { EmptyState } from '../shell/EmptyState.tsx';
import { ClocheIllustration, FridgeNoteIllustration, PotIllustration } from '../shell/illustrations/index.tsx';
import { Icon } from '../shell/Icon.tsx';
import { useNavHidden } from '../shell/navVisibility.ts';
import { StatusBarCover } from '../shell/StatusBarCover.tsx';
import { TopBar } from '../shell/SubPage.tsx';
import { SharedDishes } from './SharedDishes.tsx';

type Section = 'cooks' | 'wishes' | 'us';
// 「做過的」的排法
type View = 'cooks' | 'dishes';

export const personKey = (userId: string) => ['person', userId] as const;

// 11c 朋友的頁面 /people/:id（02 I）。點到自己到「我和朋友」分頁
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
  return <Profile userId={userId} person={person.data} personAt={person.dataUpdatedAt} />;
}

// personAt：這個人的資料讀到的時間（效能量測用）
function Profile({ userId, person, personAt }: { userId: string; person: PersonProfile; personAt: number }) {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab');
  const section: Section = tab === 'wishes' || tab === 'us' ? tab : 'cooks';
  const view: View = params.get('view') === 'dishes' ? 'dishes' : 'cooks';
  // 選哪一段、哪種排法都記在網址（取代目前這一筆歷史），從內頁返回才會回到原本那一段
  const show = (s: Section, v: View) =>
    setParams({ ...(s !== 'cooks' && { tab: s }), ...(v !== 'cooks' && { view: v }) }, { replace: true });
  const name = person.displayName;
  const avatar = useAvatar(userId);
  const viewer = useAvatarViewer(avatar.data, t('person.avatar.label', { name }));
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const hidden = useNavHidden();
  const tabsRef = useRef<HTMLDivElement>(null);
  useBottomUi(tabsRef, hidden ? 0 : 60 + 16); // 切換列高 60＋離底 16，更新提示放在它上面；收起時登記 0
  const [menu, setMenu] = useState(false);
  const nameRef = useRef<HTMLElement>(null);
  const statusRef = useRef<HTMLDivElement>(null);
  const nameGone = useUnderTopBar(nameRef, statusRef);

  return (
    // 底部留白：加上外殼的 24px，剛好是切換列的高度加上下間距
    <section className="flex flex-col pb-[calc(60px+16px+16px-24px)]">
      <TopBar
        title={name}
        titleShown={nameGone}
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
        {avatar.data ? (
          <button
            type="button"
            aria-label={t('person.avatar.view', { name })}
            onClick={viewer.open}
            className="shrink-0 rounded-full border-0 bg-transparent p-0"
          >
            <Avatar photo={avatar.data} name={name} />
          </button>
        ) : (
          <Avatar photo={avatar.data} name={name} />
        )}
        {viewer.viewer}
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <b ref={nameRef} className="truncate text-bar">
            {name}
          </b>
          {person.bio && <span className="line-clamp-2 break-words text-caption text-ink-muted">{person.bio}</span>}
        </div>
      </div>
      {/* 固定在畫面底部，位置、收起的規則和底部分頁列相同 */}
      <div
        ref={tabsRef}
        inert={hidden}
        className={`nav-motion fixed inset-x-8 bottom-4 z-10 mx-auto will-change-[translate] max-w-[528px] ${hidden ? 'translate-y-[calc(100%+16px+env(safe-area-inset-bottom))]' : ''}`}
      >
        <Tabs
          variant="segmented"
          size="sm"
          floating
          label={t('person.tabs.label')}
          value={section}
          onChange={(s) => show(s, view)}
          items={[
            { id: 'cooks', label: t('person.tab.cooks'), icon: 'recipes' },
            { id: 'wishes', label: t('person.tab.wishes'), icon: 'bulb' },
            { id: 'us', label: t('person.tab.us'), icon: 'people' },
          ]}
        />
      </div>
      <StatusBarCover ref={statusRef} />
      <div className="pt-2">
        {section === 'cooks' ? (
          <Cooks userId={userId} name={name} personAt={personAt} view={view} onView={(v) => show('cooks', v)} />
        ) : section === 'wishes' ? (
          <Wishes userId={userId} name={name} personAt={personAt} />
        ) : (
          <SharedDishes userId={userId} name={name} personAt={personAt} />
        )}
      </div>
      {menu && (
        <PersonSheet
          userId={userId}
          name={name}
          kind="friend"
          muted={person.muted}
          lookMuted={person.lookMuted}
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

// 名字那一行是不是整行捲到頂端列底下了。頂端列高 64px，再加狀態列（statusRef 的高度是安全區域，沒有瀏海時是 6px，早一點點出現沒關係）
function useUnderTopBar(ref: RefObject<HTMLElement | null>, statusRef: RefObject<HTMLElement | null>): boolean {
  const [under, setUnder] = useState(false);
  useEffect(() => {
    if (!ref.current) return;
    const top = 64 + (statusRef.current?.offsetHeight ?? 0);
    const observer = new IntersectionObserver((entries) => setUnder(entries.at(-1)?.isIntersecting === false), {
      rootMargin: `-${top}px 0px 0px 0px`,
    });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [ref, statusRef]);
  return under;
}

type SectionProps = { userId: string; name: string; personAt: number };

// 做過的：同一批紀錄的兩種排法，預設「每一次」。只讀目前這一種
function Cooks({ userId, name, personAt, view, onView }: SectionProps & { view: View; onView: (v: View) => void }) {
  const cooks = usePublishedCooks(userId, view === 'cooks');
  const dishes = useQuery({ queryKey: ['person-dishes', userId], queryFn: () => listPersonDishes(userId), enabled: view === 'dishes' });
  const shown = view === 'cooks' ? cooks : dishes;
  useScreenReady('person', !!shown.data, personAt, shown.dataUpdatedAt);
  const empty = view === 'cooks' ? cooks.data?.pages.every((p) => p.items.length === 0) : dishes.data?.length === 0;
  if (empty) return <EmptyState compact illustration={<PotIllustration />} body={t('person.empty.cooks', { name })} />;
  return (
    <>
      <IconTabs
        label={t('person.view.label')}
        value={view}
        onChange={onView}
        items={[
          { id: 'cooks', label: t('mine.view.cooks'), icon: 'grid3' },
          { id: 'dishes', label: t('mine.view.dishes'), icon: 'grid2' },
        ]}
      />
      {shown.isError ? (
        <p role="alert" className="m-0 text-caption text-error">{t('person.loadError')}</p>
      ) : view === 'cooks' ? (
        cooks.data ? <CookWallGrid cooks={cooks} /> : <WallSkeleton />
      ) : dishes.data ? (
        <DishGrid dishes={dishes.data} />
      ) : (
        <DishGridSkeleton />
      )}
    </>
  );
}

function Wishes({ userId, name, personAt }: SectionProps) {
  // 'published-cooks' 開頭：「我也想做」之後既有的 invalidate 會一起讓這份清單重讀
  const wishes = useInfiniteQuery({
    queryKey: ['published-cooks', 'person-wishes', userId],
    initialPageParam: null as FeedCursor | null,
    queryFn: ({ pageParam }) => loadPersonWishes(userId, pageParam),
    getNextPageParam: (last) => last.next,
  });
  useScreenReady('person', !!wishes.data, personAt, wishes.dataUpdatedAt);
  if (!wishes.data) {
    return wishes.isError ? <p role="alert" className="m-0 text-caption text-error">{t('person.loadError')}</p> : <FeedSkeleton />;
  }
  const items = wishes.data.pages.flatMap((p) => p.items);
  if (items.length === 0) return <EmptyState compact illustration={<FridgeNoteIllustration />} body={t('person.empty.wishes', { name })} />;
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
      <EmptyState compact illustration={<ClocheIllustration />} body={t('person.unavailable')} />
      {name.data && !closed && <PersonCard userId={userId} name={name.data} onClose={() => setClosed(true)} />}
    </section>
  );
}
