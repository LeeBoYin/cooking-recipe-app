import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type ReactNode } from 'react';
import { getMySettings, settingsExist } from '../../data/account.ts';
import { signOut } from '../../data/auth.ts';
import { queryKeys } from '../../data/hooks.ts';
import { completeGoogleSignupIfNeeded, type GoogleCompleteResult } from '../../data/invite.ts';
import { t } from '../../i18n/index.ts';
import { AppLoadingScreen } from '../../ui/Skeleton.tsx';
import { clearLastScreen } from '../shell/lastScreen.ts';
import { AuthLayout, primaryButton, secondaryButton } from './AuthLayout.tsx';

// 這台手機確認過的帳號（以使用者 ID 為鍵）；只記「確認過」，不含任何個人內容
const confirmedKey = (userId: string) => `confirmed-account:${userId}`;
function wasConfirmed(userId: string): boolean {
  try {
    return localStorage.getItem(confirmedKey(userId)) === '1';
  } catch {
    return false;
  }
}
function setConfirmed(userId: string, on: boolean) {
  try {
    if (on) localStorage.setItem(confirmedKey(userId), '1');
    else localStorage.removeItem(confirmedKey(userId));
  } catch {
    // 讀寫不到就每次都等確認，不影響功能
  }
}

// 要不要放行：確認結果出來前，認過的帳號先放行；認過的帳號只有 no_invite（真的確認失敗）才擋下，
// network 照常放行（下次打開會再確認）。第一次登入（沒認過）要等到確認 ready 才放行。
export function gateState(result: GoogleCompleteResult | null, confirmed: boolean): 'pass' | 'wait' | 'block' {
  if (result === 'ready') return 'pass';
  if (confirmed) return result === 'no_invite' ? 'block' : 'pass';
  return result === null ? 'wait' : 'block';
}

// 登入後確認註冊資料存在。Google 第一次登入還沒有，這裡呼叫 complete_google_signup 認領邀請並建立；
// 密碼登入的人一定已經有。確認用的就是個人設定那一次讀取（和 BootPrefetch 同一個查詢），不另外讀。
// 這台手機確認過的帳號直接放行、確認在背景做，背景確認失敗（no_invite）時才擋下；第一次要等確認，等的時候顯示動態的骨架（17 第七節）。
export function GoogleGate({ userId, children }: { userId: string; children: ReactNode }) {
  const [result, setResult] = useState<GoogleCompleteResult | null>(null);
  const [attempt, setAttempt] = useState(0);
  const queryClient = useQueryClient();

  useEffect(() => {
    let live = true;
    setResult(null);
    const hasAccount = async () => {
      // staleTime 0：每次打開都問伺服器；BootPrefetch 正在讀時就共用那一次
      const exists = await settingsExist(() =>
        queryClient.fetchQuery({ queryKey: queryKeys.settings, queryFn: getMySettings, staleTime: 0, retry: false }),
      );
      // 讀不到列的錯誤不留在快取，建好帳號後重新讀
      if (!exists) queryClient.removeQueries({ queryKey: queryKeys.settings, exact: true });
      return exists;
    };
    void completeGoogleSignupIfNeeded(hasAccount).then((r) => {
      if (r === 'ready') setConfirmed(userId, true);
      else if (r === 'no_invite') {
        setConfirmed(userId, false);
        clearLastScreen();
      }
      if (live) setResult(r);
    });
    return () => {
      live = false;
    };
  }, [userId, attempt, queryClient]);

  const state = gateState(result, wasConfirmed(userId));
  if (state === 'pass') return <>{children}</>;
  if (state === 'wait' || !result) return <AppLoadingScreen />;
  return (
    <AuthLayout title={t('googleGate.title')}>
      <p className="m-0 text-center text-list leading-relaxed text-ink-muted">
        {t(result === 'no_invite' ? 'googleGate.noInvite' : 'googleGate.network')}
      </p>
      {result === 'network' && (
        <button type="button" onClick={() => setAttempt((n) => n + 1)} className={primaryButton}>
          {t('googleGate.retry')}
        </button>
      )}
      <button type="button" onClick={() => void signOut()} className={result === 'network' ? secondaryButton : primaryButton}>
        {t('googleGate.signOut')}
      </button>
    </AuthLayout>
  );
}
