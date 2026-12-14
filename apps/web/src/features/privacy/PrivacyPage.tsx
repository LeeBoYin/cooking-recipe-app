import { Link } from 'react-router';
import { t, type PlainTextKey } from '../../i18n/index.ts';
import { Wordmark } from '../../ui/Wordmark.tsx';
import { SubPage } from '../shell/SubPage.tsx';

// 隱私權政策：沒登入也看得到（Google 登入的品牌驗證要一個公開的網址，放在首頁同一個網域）。
// 寄信的地址是公開的聯絡方式（02 M）。
export const CONTACT_EMAIL = 'leeboyin@gmail.com';

const SECTIONS = ['stored', 'ai', 'visibility', 'admin', 'feedback', 'events', 'where', 'delete'] as const;

function PrivacyBody() {
  return (
    <div className="flex flex-col gap-7 pb-[calc(48px+env(safe-area-inset-bottom))]">
      <div className="flex flex-col gap-2">
        <p className="m-0 text-body leading-relaxed text-ink">{t('privacy.intro')}</p>
        <p className="m-0 text-small text-ink-muted">{t('privacy.updated')}</p>
      </div>
      {SECTIONS.map((id) => (
        <section key={id} className="flex flex-col gap-2">
          <h2 className="m-0 text-list font-bold text-ink">{t(`privacy.${id}.title` as PlainTextKey)}</h2>
          <p className="m-0 whitespace-pre-line text-body leading-relaxed text-ink">
            {t(`privacy.${id}.body` as PlainTextKey)}
          </p>
        </section>
      ))}
      <section className="flex flex-col gap-2">
        <h2 className="m-0 text-list font-bold text-ink">{t('privacy.contact.title')}</h2>
        <p className="m-0 text-body leading-relaxed text-ink">
          {t('privacy.contact.body')}
          <a href={`mailto:${CONTACT_EMAIL}`} className="break-all text-brand-text underline underline-offset-2">
            {CONTACT_EMAIL}
          </a>
        </p>
      </section>
    </div>
  );
}

/** 登入後：從設定頁進來的內頁 */
export function PrivacySubPage() {
  return (
    <SubPage title={t('privacy.title')}>
      <PrivacyBody />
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
        <PrivacyBody />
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
