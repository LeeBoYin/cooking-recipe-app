import { lazy, Suspense } from 'react';
import { Link } from 'react-router';
import { t } from '../../i18n/index.ts';
import { Wordmark } from '../../ui/Wordmark.tsx';
import { SubPage } from '../shell/SubPage.tsx';

// 隱私權政策：沒登入也看得到（Google 登入的品牌驗證要一個公開的網址，放在首頁同一個網域）。
// 內文字多，放在 PrivacyBody，打開這一頁才下載。
const PrivacyBody = lazy(() => import('./PrivacyBody.tsx').then((m) => ({ default: m.PrivacyBody })));

/** 登入後：從設定頁進來的內頁 */
export function PrivacySubPage() {
  return (
    <SubPage title={t('privacy.title')}>
      <Suspense fallback={null}><PrivacyBody /></Suspense>
    </SubPage>
  );
}

/** 沒登入：從介紹頁、登入頁進來，或直接打開網址 */
export function PrivacyPublicPage() {
  return (
    <div className="min-h-dvh bg-bg">
      <header className="mx-auto flex h-16 max-w-[560px] items-center px-5 pt-[env(safe-area-inset-top)]">
        <Link to="/" aria-label={t('app.name')} className="inline-flex text-ink no-underline">
          <Wordmark label={t('app.name')} height={24} />
        </Link>
      </header>
      <main className="mx-auto max-w-[560px] px-5 pt-2">
        <h1 className="mt-0 mb-4 text-[24px] font-bold text-ink">{t('privacy.title')}</h1>
        <Suspense fallback={null}><PrivacyBody /></Suspense>
      </main>
    </div>
  );
}

/** 介紹頁、登入頁底部的連結 */
export function PrivacyLink({ className = '' }: { className?: string }) {
  return (
    <Link to="/privacy" className={`text-small text-ink-muted underline underline-offset-2 ${className}`}>
      {t('privacy.link')}
    </Link>
  );
}
