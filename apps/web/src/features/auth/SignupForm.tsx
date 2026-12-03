import { useState } from 'react';
import { rememberInviteToken, signInWithGoogle } from '../../data/invite.ts';
import { t } from '../../i18n/index.ts';
import { InAppBrowserNotice } from './InAppBrowserNotice.tsx';
import { AuthLayout, ErrorLine, primaryButton } from './AuthLayout.tsx';

// ③ 建立帳號（12 ③、02 M）：只有「用 Google 登入」。連結的 token 先記在這台手機，
// 登入後由 complete_google_signup 憑它認領邀請。成功後登入狀態改變，App 自動換成新手引導。
export function SignupForm({ token, inviterName = null }: { token: string; inviterName?: string | null }) {
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState(false);

  async function onGoogle() {
    if (pending) return;
    setPending(true);
    setFailed(false);
    rememberInviteToken(token);
    const result = await signInWithGoogle();
    // 成功時瀏覽器會轉到 Google，回來後由 App 接續
    if (result) {
      setFailed(true);
      setPending(false);
    }
  }

  return (
    <AuthLayout title={t('signup.title')}>
      {inviterName && <p className="m-0 text-center text-body font-bold">{t('signup.invitedBy', { name: inviterName })}</p>}
      <p className="m-0 text-center text-caption text-ink-muted">{t('signup.lead')}</p>
      <InAppBrowserNotice />
      <button type="button" disabled={pending} onClick={() => void onGoogle()} className={primaryButton}>
        {t('signup.google')}
      </button>
      {failed && <ErrorLine id="signIn.error.googleOther" />}
      <p className="m-0 text-center text-small text-ink-muted">{t('signup.googleHint')}</p>
      {inviterName && <p className="m-0 text-center text-small text-ink-muted">{t('signup.welcomeNote', { name: inviterName })}</p>}
    </AuthLayout>
  );
}
