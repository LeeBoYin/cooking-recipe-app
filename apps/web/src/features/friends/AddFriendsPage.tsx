import { t } from '../../i18n/index.ts';
import { InviteSection } from '../invite/InviteSection.tsx';
import { SubPage } from '../shell/SubPage.tsx';
import { FriendLinkSection } from './FriendLinkSection.tsx';

// 「加好友」（02 I、M）：依朋友有沒有在用煮啥分兩段。
// 已經在用 → 好友連結與 QR Code，對方送好友邀請、你確認；還沒加入 → 邀請連結，註冊完自動成為好友。
// 已經有帳號的人打開邀請連結也會直接成為好友、不占名額，所以選錯也沒關係。
export function AddFriendsPage() {
  return (
    <SubPage title={t('addFriends.title')}>
      <div className="flex flex-col gap-8">
        <section aria-labelledby="add-existing" className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <h2 id="add-existing" className="m-0 text-bar font-bold">{t('addFriends.existing.title')}</h2>
            <p className="m-0 text-caption leading-relaxed text-ink-muted">{t('addFriends.existing.hint')}</p>
          </div>
          <FriendLinkSection />
        </section>

        <section aria-labelledby="add-new" className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <h2 id="add-new" className="m-0 text-bar font-bold">{t('addFriends.new.title')}</h2>
            <p className="m-0 text-caption leading-relaxed text-ink-muted">{t('addFriends.new.hint')}</p>
          </div>
          <InviteSection />
        </section>

        <p className="m-0 text-small leading-relaxed text-ink-muted">{t('addFriends.mixup')}</p>
      </div>
    </SubPage>
  );
}
