import { lazy, Suspense, useEffect } from 'react';
import { takeShareReturn } from './data/shareReturn.ts';
import { BrowserRouter, Navigate, Outlet, Route, Routes, createRoutesFromChildren, matchRoutes } from 'react-router';
import { useSession } from './data/auth.ts';
import { useMySettings } from './data/hooks.ts';
import { GoogleGate } from './features/auth/GoogleGate.tsx';
import { SignInPage } from './features/auth/SignInPage.tsx';
import { isStandalone } from './pwa/install.ts';
import { PrivacyPublicPage, PrivacySubPage } from './features/privacy/PrivacyPage.tsx';
import { MePage } from './features/me/MePage.tsx';
import { MinePage } from './features/mine/MinePage.tsx';
import { WishesPage } from './features/wish/WishesPage.tsx';
import { AppShell } from './features/shell/AppShell.tsx';
import { BootPrefetch } from './features/shell/BootPrefetch.tsx';
import { InnerLayout } from './features/shell/InnerLayout.tsx';
import {
  AddFriendsPage,
  BlocksPage,
  CookRoute,
  DraftsPage,
  FeedbackPage,
  HistoryPage,
  JoinInvitePage,
  MyFeedbackPage,
  NotificationsPage,
  Onboarding,
  PersonPage,
  PostPage,
  ProfileEditPage,
  RecordEntry,
  RecordPage,
  SeasonalPage,
  SettingsPage,
  SharePage,
  SharedGroupPage,
  TrashPage,
  WishCollectionPage,
  WishCollectionsPage,
  WishDonePage,
} from './features/shell/innerPages.tsx';
import { FeedPage } from './features/shell/FeedPage.tsx';
import { Placeholder } from './features/shell/Placeholder.tsx';
import { ScreenTracker } from './features/shell/ScreenTracker.tsx';
import { TransitionRouter } from './features/shell/TransitionRouter.tsx';
import { RefreshPage } from './ui/PullToRefresh.tsx';
import { AppLoadingScreen, CollageSkeleton } from './ui/Skeleton.tsx';
import { CollageTopBar } from './features/card/CollageTopBar.tsx';
import { CARD_RATIO, readCardSize } from './features/card/cardSize.ts';
import { loadCookCardPage, loadFootprintPage, loadProfileCardPage } from './features/card/cardPages.ts';
import { t } from './i18n/index.ts';
import { markNow } from './perf/marks.ts';
import { PhotoSync } from './photos/PhotoSync.tsx';
import { OfflineBanner } from './pwa/OfflineBanner.tsx';
import { PushHost } from './pwa/PushHost.tsx';
import { PushOpenHost } from './pwa/PushOpenHost.tsx';
import { UpdatePrompt } from './pwa/UpdatePrompt.tsx';

// 管理後台與 Landing Page：獨立的區塊，已登入使用者不會下載或預快取 Landing Page
// 開發模式才有的元件展示頁（正式建置不含）
const UiGallery = import.meta.env.DEV ? lazy(() => import('./features/shell/UiGallery.tsx')) : null;
const AdminApp = lazy(() => import('./features/admin/AdminApp.tsx'));
const LandingPage = lazy(() => import('./features/landing/LandingPage.tsx').then((m) => ({ default: m.LandingPage })));
// 「拼一張」與「做成圖卡」：畫圖的程式和字型清單只有用到時才下載
// 下載期間顯示同形的骨架；進「我的菜」或自己的紀錄時會先在背景下載（cardPages.ts）
const FootprintPage = lazy(loadFootprintPage);
const ProfileCardPage = lazy(loadProfileCardPage);
const CookCardPage = lazy(loadCookCardPage);
// 公開分享頁 /s/:token（02 L、04 ADR-07）：登入與否都是同一頁，獨立打包、不進預先快取
const PublicSharePage = lazy(() => import('./features/publicShare/PublicSharePage.tsx').then((m) => ({ default: m.PublicSharePage })));
const InvitePage = lazy(() => import('./features/auth/InvitePage.tsx').then((m) => ({ default: m.InvitePage })));

// 登入後 onboarding_completed_at 還是空的，就先走新手引導（12 第三節）
function OnboardingGate() {
  const settings = useMySettings();
  if (settings.isPending) return <AppLoadingScreen />;
  if (settings.data && !settings.data.onboarding_completed_at) return <Onboarding />;
  return <Outlet />;
}

// 下層頁（有「返回」的內頁與對話頁）在路由上標 handle.inner；進出它們的轉場才播（17 第九節）。
// 從同一份路由表比對，新增內頁時不用另外維護清單。
const signedInRoutes = (
  <>
    {/* 在 /login 用密碼登入（開發與測試站）或打開舊的書籤：回首頁 */}
    <Route path="login" element={<Navigate to="/" replace />} />
    {/* 後台自己確認管理員與兩步驟驗證，不走新手引導 */}
    <Route path="admin/*" element={<Suspense fallback={null}><AdminApp /></Suspense>} />
    {/* 編輯個人資料：新手引導 ⑤ 也會進來，所以放在引導的關卡外面 */}
    <Route element={<InnerLayout />} handle={{ inner: true }}>
      <Route path="me/edit" element={<ProfileEditPage />} />
    </Route>
    <Route element={<OnboardingGate />}>
      {UiGallery && (
        <Route element={<InnerLayout />}>
          <Route path="_ui" element={<Suspense fallback={null}><UiGallery /></Suspense>} />
        </Route>
      )}
      <Route element={<InnerLayout />} handle={{ inner: true }}>
        <Route path="record" element={<RecordEntry />} />
        <Route path="record/:id/*" element={<RecordPage />} />
        <Route path="share" element={<SharePage />} />
        <Route path="drafts" element={<DraftsPage />} />
        <Route path="settings" element={<SettingsPage />} />
        <Route path="feedback" element={<FeedbackPage />} />
        <Route path="feedback/:id" element={<MyFeedbackPage />} />
        <Route path="notifications" element={<NotificationsPage />} />
        <Route path="trash" element={<TrashPage />} />
        <Route path="privacy" element={<PrivacySubPage />} />
        <Route path="add-friend" element={<AddFriendsPage />} />
        <Route path="blocks" element={<BlocksPage />} />
        {/* 舊網址：好友頁搬到「我」，邀請朋友與好友代號合成「加好友」 */}
        <Route path="friends" element={<Navigate to="/me#friends" replace />} />
        <Route path="friend-link" element={<Navigate to="/add-friend" replace />} />
        <Route path="invite-friends" element={<Navigate to="/add-friend" replace />} />
        <Route path="history/:versionId" element={<HistoryPage />} />
        <Route path="people/:id" element={<RefreshPage><PersonPage /></RefreshPage>} />
        <Route path="people/:id/us/:kind" element={<RefreshPage><SharedGroupPage /></RefreshPage>} />
        <Route path="cook/:id" element={<CookRoute />} />
        <Route
          path="cooks/:id/card"
          element={<Suspense fallback={<CollageSkeleton bar={<CollageTopBar title={t('card.cook.title')} />} ratio={CARD_RATIO[readCardSize()]} />}><CookCardPage /></Suspense>}
        />
        <Route
          path="mine/footprint"
          element={<Suspense fallback={<CollageSkeleton bar={<CollageTopBar title={t('card.footprint.pageTitle')} />} ratio={CARD_RATIO[readCardSize()]} />}><FootprintPage /></Suspense>}
        />
        <Route
          path="me/card"
          element={<Suspense fallback={<CollageSkeleton bar={<CollageTopBar title={t('card.profile.pageTitle')} />} ratio={CARD_RATIO[readCardSize()]} />}><ProfileCardPage /></Suspense>}
        />
        <Route path="wishes/done" element={<WishDonePage />} />
        <Route path="wishes/collections" element={<WishCollectionsPage />} />
        <Route path="wishes/collections/:id" element={<WishCollectionPage />} />
        <Route path="post/:id" element={<PostPage />} />
        <Route path="seasonal/:year/:month" element={<RefreshPage><SeasonalPage /></RefreshPage>} />
      </Route>
      <Route element={<AppShell />}>
        <Route index element={<RefreshPage><FeedPage /></RefreshPage>} />
        <Route path="dishes" element={<RefreshPage><MinePage /></RefreshPage>} />
        <Route path="wishes" element={<RefreshPage><WishesPage /></RefreshPage>} />
        <Route path="me" element={<RefreshPage><MePage /></RefreshPage>} />
        <Route path="*" element={<Placeholder />} />
      </Route>
    </Route>
    {/* 已經登入還點到邀請連結：和邀請的人成為好友（02 M） */}
    <Route path="invite/:token" element={<JoinInvitePage />} />
    <Route path="invite/*" element={<Navigate to="/" replace />} />
    {/* 舊的好友連結：已經改成好友代號，導到加好友頁 */}
    <Route path="friend/*" element={<Navigate to="/add-friend" replace />} />
  </>
);
const signedInRouteObjects = createRoutesFromChildren(signedInRoutes);
function isInnerPath(pathname: string): boolean {
  return matchRoutes(signedInRouteObjects, pathname)?.some((m) => (m.route.handle as { inner?: boolean } | undefined)?.inner) ?? false;
}

// 從公開分享頁去登入的人，登入完回那一頁（那一頁再帶到紀錄）
function ShareReturn() {
  useEffect(() => {
    const token = takeShareReturn();
    if (token) window.location.replace(`/s/${token}`);
  }, []);
  return null;
}

export function App() {
  const session = useSession();
  // 停在登入頁：這次的「開 App 到動態可用」不算
  useEffect(() => {
    if (session === null || window.location.pathname.startsWith('/s/')) markNow('void');
  }, [session]);

  // 公開分享頁自己一套路由：不等登入狀態、不走 Google 與新手引導的關卡。離開這一頁的連結都整頁重新載入
  if (window.location.pathname.startsWith('/s/')) {
    return (
      <>
        <BrowserRouter>
          <Suspense fallback={null}>
            <Routes>
              <Route path="s/:token" element={<PublicSharePage />} />
              <Route path="*" element={<PublicSharePage />} />
            </Routes>
          </Suspense>
        </BrowserRouter>
        <OfflineBanner />
        <UpdatePrompt />
      </>
    );
  }

  return (
    <>
      {/* 還在還原登入狀態時顯示動態的骨架，避免登入頁閃一下 */}
      {session === undefined ? <AppLoadingScreen /> : session ? (
        <GoogleGate userId={session.user.id}>
        {/* key：換帳號時重新掛載，記住的捲動位置不沿用 */}
        <TransitionRouter key={session.user.id} isInner={isInnerPath}>
          <BootPrefetch userId={session.user.id} isInner={isInnerPath} />
          <ShareReturn />
          <PhotoSync />
          <PushHost />
          <PushOpenHost />
          <ScreenTracker />
          <Routes>
            {signedInRoutes}
          </Routes>
        </TransitionRouter>
        </GoogleGate>
      ) : (
        <BrowserRouter>
          <Suspense fallback={null}>
            <Routes>
              <Route path="invite/:token" element={<InvitePage />} />
              <Route path="login" element={<SignInPage />} />
              <Route path="privacy" element={<PrivacyPublicPage />} />
              <Route path="*" element={isStandalone() ? <SignInPage /> : <LandingPage />} />
            </Routes>
          </Suspense>
        </BrowserRouter>
      )}
      <OfflineBanner />
      <UpdatePrompt />
    </>
  );
}
