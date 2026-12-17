import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { signIn, type SignInError } from '../../data/auth.ts';
import { signInWithGoogle, takeGoogleReturnError } from '../../data/invite.ts';
import { t, type PlainTextKey } from '../../i18n/index.ts';
import { isStandalone } from '../../pwa/install.ts';
import { Wordmark } from '../../ui/Wordmark.tsx';
import { ErrorLine, linkButton, primaryButton } from './AuthLayout.tsx';
import { PrivacyLink } from '../privacy/PrivacyPage.tsx';
import { InAppBrowserNotice } from './InAppBrowserNotice.tsx';
import { isInAppBrowser, passwordLoginEnabled } from './loginMethods.ts';

// Google 登入被擋下後會帶著錯誤回到網址；只在 App 開啟時讀一次
const googleReturnError = takeGoogleReturnError();

const ERROR_MESSAGE: Record<SignInError, PlainTextKey> = {
  invalid_credentials: 'signIn.error.invalidCredentials',
  network: 'signIn.error.network',
  unknown: 'signIn.error.unknown',
};

export function SignInPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<SignInError | null>(null);
  const [pending, setPending] = useState(false);
  const [googleFailed, setGoogleFailed] = useState(false);
  const standalone = isStandalone();

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setError(null);
    const result = await signIn(email, password);
    // 成功時登入狀態會改變，畫面自動換成首頁
    if (result) {
      setError(result);
      setPending(false);
    }
  }

  async function onGoogle() {
    if (pending) return;
    setPending(true);
    setError(null);
    setGoogleFailed(false);
    const result = await signInWithGoogle();
    // 成功時瀏覽器會轉到 Google，回來後由 App 接續
    if (result) {
      setGoogleFailed(true);
      setPending(false);
    }
  }

  const showPassword = passwordLoginEnabled();
  const googleError = googleFailed ? 'signIn.error.googleOther' : googleReturnError ? 'signIn.error.googleOther' : null;

  return (
    <main className="mx-auto flex min-h-dvh max-w-[560px] flex-col items-center px-4 pt-[calc(56px+env(safe-area-inset-top))] pb-[max(env(safe-area-inset-bottom),24px)]">
      <Wordmark label={t('app.name')} height={34} />
      <h1 className="sr-only">{t('app.name')}</h1>
      <p className="mt-3 mb-0 text-center text-caption text-ink-muted">
        {t('signIn.tagline')}
      </p>

      <div className="mt-6 flex w-full flex-col gap-3">
        {/* App 內建的瀏覽器裡 Google 一定擋下，不放按鈕，只說明怎麼換瀏覽器 */}
        {isInAppBrowser(navigator.userAgent) ? (
          <InAppBrowserNotice />
        ) : (
          <>
            <button type="button" disabled={pending} onClick={() => void onGoogle()} className={primaryButton}>
              {t('signIn.google')}
            </button>
            <p className="m-0 text-center text-small text-ink-muted">{t('signIn.googleHint')}</p>
            {googleError && <ErrorLine id={googleError} />}
          </>
        )}
      </div>

      {showPassword && (
        <>
          <p className="mt-6 mb-2 text-small text-ink-muted">{t('signIn.devOnly')}</p>
        <form onSubmit={(e) => void onSubmit(e)} className="flex w-full flex-col gap-3 rounded-card bg-surface p-4" noValidate>
          <label className="flex flex-col gap-1">
            <span className="text-caption font-bold">
              {t('signIn.email')}
            </span>
            <input
              type="email"
              name="email"
              autoComplete="username"
              inputMode="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="h-12 rounded-full border-0 bg-bg px-3 text-body text-ink"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-caption font-bold">
              {t('signIn.password')}
            </span>
            <input
              type="password"
              name="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="h-12 rounded-full border-0 bg-bg px-3 text-body text-ink"
            />
          </label>

          {error && <ErrorLine id={ERROR_MESSAGE[error]} />}

          <button
            type="submit"
            disabled={pending || email.trim() === '' || password === ''}
            className="mt-1 h-12 rounded-full border-0 bg-brand text-body font-bold text-on-brand disabled:opacity-60"
          >
            {t(pending ? 'signIn.submitting' : 'signIn.submit')}
          </button>
        </form>
        </>
      )}

      {!standalone && (
        <Link to="/" className={`mt-2 inline-flex items-center no-underline ${linkButton}`}>
          {t('signIn.backToLanding')}
        </Link>
      )}
      <p className="mt-auto mb-0 max-w-[320px] pt-8 text-center text-small text-ink-muted">
        {t('signIn.inviteOnly')}
      </p>
      <PrivacyLink className="mt-3" />
    </main>
  );
}
