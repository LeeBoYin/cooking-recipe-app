import { lazy, Suspense } from 'react';
import { BrowserRouter, Navigate, Outlet, Route, useLocation, Routes, createRoutesFromChildren, matchRoutes } from 'react-router';
import { useSession } from './data/auth.ts';
import { useMySettings } from './data/hooks.ts';
import { GoogleGate } from './features/auth/GoogleGate.tsx';
import { InvitePage } from './features/auth/InvitePage.tsx';
import { JoinInvitePage } from './features/auth/JoinInvitePage.tsx';
import { SignInPage } from './features/auth/SignInPage.tsx';
import { AddFriendPage } from './features/friends/AddFriendPage.tsx';
import { BlocksPage } from './features/friends/BlocksPage.tsx';
import { AddFriendsPage } from './features/friends/AddFriendsPage.tsx';
import { PendingFriendLink, SignInForFriendLink } from './features/friends/PendingFriendLink.tsx';
import { RecordEntry } from './features/record/RecordEntry.tsx';
import { RecordPage } from './features/record/RecordPage.tsx';
import { NotificationsPage } from './features/notifications/NotificationsPage.tsx';
import { CookRoute } from './features/feed/CookRoute.tsx';
import { DraftsPage } from './features/mine/DraftsPage.tsx';
import { HistoryPage } from './features/mine/HistoryPage.tsx';
import { MePage } from './features/me/MePage.tsx';
import { SettingsPage } from './features/me/SettingsPage.tsx';
import { TrashPage } from './features/me/TrashPage.tsx';
import { MinePage } from './features/mine/MinePage.tsx';
import { WishesPage } from './features/wish/WishesPage.tsx';
import { SharePage } from './features/wish/SharePage.tsx';
import { Onboarding } from './features/onboarding/Onboarding.tsx';
import { AppShell } from './features/shell/AppShell.tsx';
import { InnerLayout } from './features/shell/InnerLayout.tsx';
import { FeedPage } from './features/shell/FeedPage.tsx';
import { Placeholder } from './features/shell/Placeholder.tsx';
import { ScreenTracker } from './features/shell/ScreenTracker.tsx';
import { TransitionRouter } from './features/shell/TransitionRouter.tsx';
import { AppLoadingScreen } from './ui/Skeleton.tsx';
import { PhotoSync } from './photos/PhotoSync.tsx';
import { OfflineBanner } from './pwa/OfflineBanner.tsx';
import { UpdatePrompt } from './pwa/UpdatePrompt.tsx';

// 管理後台：獨立的區塊，只有進 /admin 才下載（不進預先快取）
// 開發模式才有的元件展示頁（正式建置不含）
const UiGallery = import.meta.env.DEV ? lazy(() => import('./features/shell/UiGallery.tsx')) : null;
const AdminApp = lazy(() => import('./features/admin/AdminApp.tsx'));

// 登入後 onboarding_completed_at 還是空的，就先走新手引導（12 第三節）
function OnboardingGate() {
  const settings = useMySettings();
  const { pathname } = useLocation();
  if (settings.isPending) return <AppLoadingScreen />;
  // 新手引導的「發第一道菜」會走到發紀錄的畫面；發完或離開，回到動態時接著走收尾
  if (settings.data && !settings.data.onboarding_completed_at && !pathname.startsWith('/record')) return <Onboarding />;
  return <Outlet />;
}

// 下層頁（有「返回」的內頁與對話頁）在路由上標 handle.inner；進出它們的轉場才播（17 第九節）。
// 從同一份路由表比對，新增內頁時不用另外維護清單。
const signedInRoutes = (
  <>
    {/* 後台自己確認管理員與兩步驟驗證，不走新手引導 */}
    <Route path="admin/*" element={<Suspense fallback={null}><AdminApp /></Suspense>} />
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
        <Route path="notifications" element={<NotificationsPage />} />
        <Route path="trash" element={<TrashPage />} />
        <Route path="add-friend" element={<AddFriendsPage />} />
        <Route path="blocks" element={<BlocksPage />} />
        {/* 舊網址：好友頁搬到「我」，邀請朋友與好友連結合成「加好友」 */}
        <Route path="friends" element={<Navigate to="/me#friends" replace />} />
        <Route path="friend-link" element={<Navigate to="/add-friend" replace />} />
        <Route path="invite-friends" element={<Navigate to="/add-friend" replace />} />
        <Route path="history/:versionId" element={<HistoryPage />} />
        <Route path="cook/:id" element={<CookRoute />} />
      </Route>
      <Route element={<AppShell />}>
        <Route index element={<FeedPage />} />
        <Route path="dishes" element={<MinePage />} />
        <Route path="wishes" element={<WishesPage />} />
        <Route path="me" element={<MePage />} />
        <Route path="*" element={<Placeholder />} />
      </Route>
    </Route>
    {/* 已經登入還點到邀請連結：和邀請的人成為好友（02 M） */}
    <Route path="invite/:token" element={<JoinInvitePage />} />
    <Route path="invite/*" element={<Navigate to="/" replace />} />
    {/* 已經登入的人打開別人的好友連結：看對方是誰，按了才送出好友邀請（02 I） */}
    <Route path="friend/:token" element={<AddFriendPage />} />
  </>
);
const signedInRouteObjects = createRoutesFromChildren(signedInRoutes);
function isInnerPath(pathname: string): boolean {
  return matchRoutes(signedInRouteObjects, pathname)?.some((m) => (m.route.handle as { inner?: boolean } | undefined)?.inner) ?? false;
}

export function App() {
  const session = useSession();

  return (
    <>
      {/* 還在還原登入狀態時顯示動態的骨架，避免登入頁閃一下 */}
      {session === undefined ? <AppLoadingScreen /> : session ? (
        <GoogleGate userId={session.user.id}>
        <TransitionRouter isInner={isInnerPath}>
          <PhotoSync />
          <ScreenTracker />
          <PendingFriendLink />
          <Routes>
            {signedInRoutes}
          </Routes>
        </TransitionRouter>
        </GoogleGate>
      ) : (
        <BrowserRouter>
          <Routes>
            <Route path="invite/:token" element={<InvitePage />} />
            <Route path="friend/:token" element={<SignInForFriendLink />} />
            <Route path="*" element={<SignInPage />} />
          </Routes>
        </BrowserRouter>
      )}
      <OfflineBanner />
      <UpdatePrompt />
    </>
  );
}
