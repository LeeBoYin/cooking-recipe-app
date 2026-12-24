import { useState } from 'react';
import { inviteUrl, pendingInviteToken } from '../../data/invite.ts';
import { publicOrigin } from '../../data/publicOrigin.ts';
import { publicShareUrl } from '../../data/publicShare.ts';
import { peekShareReturn } from '../../data/shareReturn.ts';
import { t } from '../../i18n/index.ts';
import { isInAppBrowser } from './loginMethods.ts';
import { secondaryButton } from './AuthLayout.tsx';

// 在 LINE 等 App 內建的瀏覽器打開時：說明 Google 不能在這裡登入，並提供複製連結。
export function InAppBrowserNotice() {
  const [copied, setCopied] = useState(false);
  if (!isInAppBrowser(navigator.userAgent)) return null;
  async function copy() {
    try {
      // 點過邀請連結的人，不管現在在哪一頁，都複製邀請連結：換瀏覽器後邀請才不會丟。
      // 從公開分享頁來登入的人複製那一頁：換瀏覽器後才回得到同一筆
      const invite = pendingInviteToken();
      const share = peekShareReturn();
      await navigator.clipboard.writeText(
        invite ? inviteUrl(publicOrigin(), invite) : share ? publicShareUrl(publicOrigin(), share) : window.location.href,
      );
      setCopied(true);
    } catch {
      // 複製失敗時，說明文字還在，使用者可以自己用「⋯」選單開外部瀏覽器
    }
  }
  return (
    <div role="status" className="flex flex-col gap-2 rounded-card bg-surface p-4">
      <p className="m-0 text-caption">{t('signIn.inAppBrowser')}</p>
      <button type="button" onClick={() => void copy()} className={secondaryButton}>
        {t(copied ? 'signIn.linkCopied' : 'signIn.copyLink')}
      </button>
    </div>
  );
}
