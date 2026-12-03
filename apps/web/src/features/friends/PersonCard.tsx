import { useState } from 'react';
import { useAvatar } from '../../data/hooks.ts';
import { t } from '../../i18n/index.ts';
import { Button } from '../../ui/Button.tsx';
import { Sheet } from '../../ui/Sheet.tsx';
import { Avatar } from '../me/Avatar.tsx';
import { requestSent, useSendFriendRequest, type RequestVia } from './useSendFriendRequest.ts';

// 個人小卡（02 I〈直接送好友邀請〉）：點朋友的朋友的頭像打開，頭像、暱稱、「加好友」。
// 已經是好友或已經送出時按鈕換成說明
export function PersonCard({
  userId,
  name,
  already,
  via = 'person',
  onSent,
  onClose,
}: {
  userId: string;
  name: string;
  // 開啟時就已經送出邀請（pending_sent）或已經是好友（friend）
  already?: 'sent' | 'friend';
  via?: RequestVia;
  // 在小卡上送出邀請後通知外面（外面的按鈕跟著換成已送出）
  onSent?: () => void;
  onClose: () => void;
}) {
  const avatar = useAvatar(userId);
  const [sent, setSent] = useState(already === 'sent');
  const send = useSendFriendRequest(via, name, (r) => {
    if (requestSent(r)) {
      setSent(true);
      onSent?.();
    }
  });
  return (
    <Sheet label={name} onClose={onClose}>
      {() => (
        <div className="flex flex-col items-center gap-3 py-2">
          <Avatar photo={avatar.data} name={name} size={72} />
          <h2 className="m-0 text-card-title font-bold">{name}</h2>
          {already === 'friend' ? (
            <p className="m-0 text-caption text-ink-muted">{t('friends.person.known')}</p>
          ) : sent ? (
            <p className="m-0 text-caption text-ink-muted">{t('friends.suggestions.sent')}</p>
          ) : (
            <Button variant="outline" disabled={send.isPending} onClick={() => send.mutate(userId)}>
              {t('friends.suggestions.add')}
            </Button>
          )}
        </div>
      )}
    </Sheet>
  );
}
