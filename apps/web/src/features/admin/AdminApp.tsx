// 管理後台 /admin（02 L、04 ADR-15）。程式碼分割成獨立的區塊，不放進 Service Worker 預先快取，一般使用者不會下載。
// 進入前依序確認：是系統管理員（不是的人直接回首頁，看不到任何後台內容）→ 兩步驟驗證（aal2）。
// 要在最前面：後台的文字、和內頁共用的文字先補上
import '../../i18n/admin.ts';
import '../../i18n/inner.ts';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Link, Navigate, Outlet, Route, Routes, useLocation } from 'react-router';
import { adminApi, adminErrorOf, verifiedTotpFactorId } from '../../data/admin.ts';
import { supabase } from '../../data/supabase.ts';
import { t, type PlainTextKey } from '../../i18n/index.ts';
import { AuthLayout, ErrorLine, linkButton } from '../auth/AuthLayout.tsx';
import { DictionaryPage } from './DictionaryPage.tsx';
import { EngagementPage } from './EngagementPage.tsx';
import { ErrorsPage } from './ErrorsPage.tsx';
import { FeaturesPage } from './FeaturesPage.tsx';
import { FeedbackPage } from './FeedbackPage.tsx';
import { badge, navCounts, useOverview, type NavId } from './overview.ts';
import { OverviewPage } from './OverviewPage.tsx';
import { PerfPage } from './PerfPage.tsx';
import { SeasonalCardsPage } from './SeasonalCardsPage.tsx';
import { AiUsagePage } from './AiUsagePage.tsx';
import { InvitesPage } from './InvitesPage.tsx';
import { LogsPage } from './LogsPage.tsx';
import { MfaEnroll, MfaVerify } from './mfa.tsx';
import { SettingsPage } from './SettingsPage.tsx';
import { UsersPage } from './UsersPage.tsx';

type Gate = { kind: 'loading' } | { kind: 'forbidden' } | { kind: 'enroll' } | { kind: 'verify'; factorId: string } | { kind: 'ready' } | { kind: 'error' };

function useGate(): [Gate, () => void] {
  const [gate, setGate] = useState<Gate>({ kind: 'loading' });
  const check = useCallback(async () => {
    try {
      await adminApi.config();
      setGate({ kind: 'ready' });
    } catch (e) {
      const code = adminErrorOf(e);
      if (code === 'forbidden' || code === 'unauthorized') return setGate({ kind: 'forbidden' });
      if (code !== 'mfa_required') return setGate({ kind: 'error' });
      try {
        const factorId = await verifiedTotpFactorId();
        setGate(factorId ? { kind: 'verify', factorId } : { kind: 'enroll' });
      } catch {
        setGate({ kind: 'error' });
      }
    }
  }, []);
  useEffect(() => {
    void check();
  }, [check]);
  return [gate, () => void check()];
}

// 6 頁（02 N）；一頁有好幾塊時用頁面上方的分頁切換，每個分頁有自己的網址，第一個是點導覽時打開的
type Tab = { path: string; id: PlainTextKey; page: ReactNode };
const NAV: readonly { id: NavId; label: PlainTextKey; tabs: readonly Tab[] }[] = [
  { id: 'overview', label: 'admin.nav.overview', tabs: [{ path: '', id: 'admin.nav.overview', page: <OverviewPage /> }] },
  {
    id: 'data',
    label: 'admin.nav.data',
    tabs: [
      { path: 'metrics', id: 'admin.nav.metrics', page: <EngagementPage /> },
      { path: 'features', id: 'admin.nav.features', page: <FeaturesPage /> },
      { path: 'perf', id: 'admin.nav.perf', page: <PerfPage /> },
    ],
  },
  { id: 'feedback', label: 'admin.nav.feedback', tabs: [{ path: 'feedback', id: 'admin.nav.feedback', page: <FeedbackPage /> }] },
  {
    id: 'friends',
    label: 'admin.nav.friends',
    tabs: [
      { path: 'users', id: 'admin.nav.users', page: <UsersPage /> },
      { path: 'invites', id: 'admin.nav.invites', page: <InvitesPage /> },
    ],
  },
  {
    id: 'content',
    label: 'admin.nav.content',
    tabs: [
      { path: 'seasonal', id: 'admin.nav.seasonal', page: <SeasonalCardsPage /> },
      { path: 'dictionary', id: 'admin.nav.dictionary', page: <DictionaryPage /> },
    ],
  },
  {
    id: 'system',
    label: 'admin.nav.system',
    tabs: [
      { path: 'errors', id: 'admin.nav.errors', page: <ErrorsPage /> },
      { path: 'ai', id: 'admin.nav.ai', page: <AiUsagePage /> },
      { path: 'settings', id: 'admin.nav.settings', page: <SettingsPage /> },
      { path: 'logs', id: 'admin.nav.logs', page: <LogsPage /> },
    ],
  },
];
const tabUrl = (path: string) => (path ? `/admin/${path}` : '/admin');

// 本月 AI 預算用到 80%（降級）或 100%（用完）時，每一頁的頂端都顯示醒目提示（02 L）。讀不到就不顯示。
function BudgetBanner() {
  const usage = useQuery({ queryKey: ['admin', 'ai-usage', 'current'], queryFn: () => adminApi.aiUsage(), retry: false });
  const state = usage.data?.state;
  if (!usage.data || state === undefined || state === 'ok') return null;
  return (
    <div role="alert" className={`mb-4 rounded-card border-2 px-4 py-3 ${state === 'exhausted' ? 'border-error' : 'border-brand bg-brand-soft'}`}>
      <p className="m-0 font-bold">
        {t(`admin.ai.banner.${state}`)}
      </p>
      <Link to="/admin/ai" className="text-caption text-ink underline underline-offset-4">
        {t('admin.ai.banner.link')}
      </Link>
    </div>
  );
}

function Layout() {
  const { pathname } = useLocation();
  const path = pathname.split('/')[2] ?? '';
  const current = NAV.find((n) => n.tabs.some((tab) => tab.path === path));
  const counts = navCounts(useOverview().data);
  return (
    <div className="min-h-dvh bg-bg md:flex">
      <div className="flex flex-col gap-1 border-b border-line bg-surface px-4 pt-3 pb-1.5 md:sticky md:top-0 md:h-dvh md:w-48 md:shrink-0 md:border-r md:border-b-0 md:py-6">
        <div className="flex items-center justify-between">
          <span className="text-card-title font-bold">{t('admin.title')}</span>
          <Link to="/" className="min-h-10 content-center text-caption text-ink-muted underline underline-offset-4 md:hidden">{t('admin.backToApp')}</Link>
        </div>
        <nav aria-label={t('admin.title')}>
          <ul className="-mx-2 my-0 flex list-none justify-between p-0 md:mx-0 md:mt-3 md:flex-col md:gap-1">
            {NAV.map((n) => {
              const on = n === current;
              const count = counts[n.id] ?? 0;
              return (
                <li key={n.id}>
                  <Link
                    to={tabUrl(n.tabs[0]!.path)}
                    aria-current={on ? 'page' : undefined}
                    className={`flex min-h-10 items-center gap-1 rounded-card px-2 text-caption font-bold whitespace-nowrap no-underline md:px-3 ${on ? 'bg-brand-soft text-ink' : 'text-ink-muted'}`}
                  >
                    {t(n.label)}
                    {count > 0 && <span className="text-tab tabular-nums" aria-label={t('admin.nav.todo', { n: count })}>{badge(count)}</span>}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
        <Link to="/" className="mt-auto hidden min-h-10 content-center text-caption text-ink-muted underline underline-offset-4 md:block">{t('admin.backToApp')}</Link>
      </div>
      <main className="mx-auto w-full max-w-[960px] min-w-0 flex-1 px-4 py-4 md:px-8 md:py-6">
        <BudgetBanner />
        {current && current.tabs.length > 1 && (
          <nav aria-label={t(current.label)} className="mb-4 flex border-b border-divider">
            {current.tabs.map((tab) => (
              <Link
                key={tab.path}
                to={tabUrl(tab.path)}
                aria-current={tab.path === path ? 'page' : undefined}
                className={`min-h-11 flex-1 content-center border-b-2 text-center text-list no-underline ${tab.path === path ? 'border-ink font-bold text-ink' : 'border-transparent text-ink-muted'}`}
              >
                {t(tab.id)}
              </Link>
            ))}
          </nav>
        )}
        <Outlet />
      </main>
    </div>
  );
}

export function AdminApp() {
  const [gate, recheck] = useGate();

  switch (gate.kind) {
    case 'loading':
      return null; // 還沒確認是管理員之前，什麼都不顯示
    case 'forbidden':
      return <Navigate to="/" replace />;
    case 'enroll':
      return <MfaEnroll onDone={recheck} />;
    case 'verify':
      return <MfaVerify factorId={gate.factorId} onDone={recheck} />;
    case 'error':
      return (
        <AuthLayout title={t('admin.title')}>
          <ErrorLine id="admin.error.network" />
          <div className="flex justify-center gap-2">
            <button type="button" className={linkButton} onClick={recheck}>{t('admin.retry')}</button>
            <button type="button" className={linkButton} onClick={() => void supabase().auth.signOut()}>{t('admin.signOut')}</button>
          </div>
        </AuthLayout>
      );
    case 'ready':
      return (
        <Routes>
          <Route element={<Layout />}>
            {NAV.flatMap((n) => n.tabs).map((tab) =>
              tab.path ? <Route key={tab.path} path={tab.path} element={tab.page} /> : <Route key="index" index element={tab.page} />,
            )}
            <Route path="*" element={<Navigate to="/admin" replace />} />
          </Route>
        </Routes>
      );
  }
}

export default AdminApp;
