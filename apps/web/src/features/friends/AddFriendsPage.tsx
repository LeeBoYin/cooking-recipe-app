import { t } from '../../i18n/index.ts';
import { InviteSection } from '../invite/InviteSection.tsx';
import { SubPage } from '../shell/SubPage.tsx';
import { FriendCodeSection } from './FriendCodeSection.tsx';
import { FriendSuggestions } from './FriendSuggestions.tsx';
import { SentRequests } from './SentRequests.tsx';

// 「加好友」（02 I、M）：依朋友有沒有在用煮啥分兩段。
// 已經在用 → 輸入朋友的 6 碼好友代號、送出好友邀請，對方確認；還沒加入 → 我發出的邀請，註冊完自動成為好友。
// 已經有帳號的人打開邀請連結也會直接成為好友、不占名額，所以傳錯也沒關係。
// 最上面是自己送出、還在等回覆的邀請，和可能認識的人（都沒有就不顯示）。
export function AddFriendsPage() {
  return (
    <SubPage title={t('addFriends.title')}>
      <div className="flex flex-col gap-8">
        <div className="flex flex-col gap-5 empty:hidden">
          <SentRequests />
          <FriendSuggestions />
        </div>

        <section aria-labelledby="add-existing" className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <h2 id="add-existing" className="m-0 text-bar font-bold">{t('addFriends.existing.title')}</h2>
            <p className="m-0 text-caption leading-relaxed text-ink-muted">{t('addFriends.existing.hint')}</p>
          </div>
          <FriendCodeSection />
        </section>

        <section aria-labelledby="add-new" className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <h2 id="add-new" className="m-0 scroll-mt-[calc(64px+env(safe-area-inset-top))] text-bar font-bold">{t('addFriends.new.title')}</h2>
            <p className="m-0 text-caption leading-relaxed text-ink-muted">{t('addFriends.new.hint')}</p>
          </div>
          <InviteSection />
        </section>

        <p className="m-0 text-small leading-relaxed text-ink-muted">{t('addFriends.mixup')}</p>
      </div>
    </SubPage>
  );
}
