import { useEffect, useState, type ReactNode } from 'react';
import { importQuietly } from '../../pwa/bootDiagnostics.ts';
import { AppLoadingScreen, CookSkeleton, DishGridSkeleton, FeedSkeleton, MeSkeleton, ProfileEditSkeleton, RowsSkeleton } from '../../ui/Skeleton.tsx';
import { once } from './once.ts';
import { SubPage } from './SubPage.tsx';

// 內頁的程式（innerPagesBundle.ts）不放進啟動檔：分頁先畫出來，畫面空下來再下載。
// 直接從內頁打開（推播、連結、重新整理）時馬上下載，等的這一下顯示骨架。
type Bundle = typeof import('./innerPagesBundle.ts');

const bundle = once<Bundle>(() => import('./innerPagesBundle.ts'));

/** 在背景先下載；失敗就算了，真的打開內頁時會再試 */
export function preloadInnerPages(now: boolean): void {
  const run = () => void importQuietly(bundle.load);
  if (now) run();
  else if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(run, { timeout: 3000 });
  else window.setTimeout(run, 1500);
}

// 不用 React 的 lazy()：它就算檔案已經下載好，第一次還是會先畫一次 fallback，
// 換頁的動畫（TransitionRouter 的 flushSync）會把那一格骨架拍進去。
function innerPage(name: keyof Bundle, skeleton: ReactNode) {
  return function InnerPage() {
    const [pages, setPages] = useState(bundle.get);
    const [error, setError] = useState<unknown>();
    useEffect(() => {
      if (pages) return;
      let active = true;
      bundle.load().then(
        (m) => { if (active) setPages(m); },
        (e: unknown) => { if (active) setError(e); },
      );
      return () => { active = false; };
    }, [pages]);
    // 交給 ErrorBoundary：清快取、重新載入一次
    if (error) throw error;
    if (!pages) return skeleton;
    const Page = pages[name];
    return <Page />;
  };
}

const rows = <SubPage><RowsSkeleton /></SubPage>;
const card = <SubPage><FeedSkeleton count={1} /></SubPage>;
// 沒有可以先畫的內容：只留返回
const bar = <SubPage>{null}</SubPage>;

export const JoinInvitePage = innerPage('JoinInvitePage', <AppLoadingScreen />);
export const CookRoute = innerPage('CookRoute', <SubPage><CookSkeleton /></SubPage>);
export const PostPage = innerPage('PostPage', card);
export const FeedbackPage = innerPage('FeedbackPage', bar);
export const MyFeedbackPage = innerPage('MyFeedbackPage', rows);
export const AddFriendsPage = innerPage('AddFriendsPage', rows);
export const BlocksPage = innerPage('BlocksPage', rows);
export const ProfileEditPage = innerPage('ProfileEditPage', <SubPage><ProfileEditSkeleton /></SubPage>);
export const SettingsPage = innerPage('SettingsPage', rows);
export const TrashPage = innerPage('TrashPage', rows);
export const DraftsPage = innerPage('DraftsPage', <SubPage><RowsSkeleton thumb /></SubPage>);
export const HistoryPage = innerPage('HistoryPage', card);
export const NotificationsPage = innerPage('NotificationsPage', rows);
export const Onboarding = innerPage('Onboarding', <AppLoadingScreen />);
export const PersonPage = innerPage('PersonPage', <SubPage><MeSkeleton /></SubPage>);
export const SharedGroupPage = innerPage('SharedGroupPage', rows);
export const RecordEntry = innerPage('RecordEntry', bar);
export const RecordPage = innerPage('RecordPage', bar);
export const SeasonalMonthsPage = innerPage('SeasonalMonthsPage', rows);
export const SeasonalPage = innerPage('SeasonalPage', card);
export const SharePage = innerPage('SharePage', bar);
export const WishCollectionPage = innerPage('WishCollectionPage', rows);
export const WishCollectionsPage = innerPage('WishCollectionsPage', <SubPage><DishGridSkeleton count={4} /></SubPage>);
export const WishDonePage = innerPage('WishDonePage', rows);
