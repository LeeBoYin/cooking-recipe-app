import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { getMutualFriends } from '../../data/friends.ts';
import { useAvatar } from '../../data/hooks.ts';
import { t } from '../../i18n/index.ts';
import { Button } from '../../ui/Button.tsx';
import { Sheet } from '../../ui/Sheet.tsx';
import { Avatar } from '../me/Avatar.tsx';
import { mutualText } from './mutualText.ts';
import { useAcceptFriendRequest } from './useAcceptFriendRequest.ts';
import { useFriendRequests } from './useFriendRequests.ts';
import { requestSent, useSendFriendRequest, type RequestVia } from './useSendFriendRequest.ts';

// 個人小卡（02 I〈朋友的頁面〉〈直接送好友邀請〉）：點朋友的朋友的頭像打開，頭像、暱稱、
// 「阿美、阿華的朋友」（沒有共同好友就沒有這一行）、「加好友」。
// 已經是好友或已經送出時按鈕換成說明；對方已經邀請我時按鈕是「確認」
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
  const mutual = useQuery({ queryKey: ['mutual-friends', userId], queryFn: () => getMutualFriends(userId) });
  const request = useFriendRequests().data?.find((r) => r.userId === userId);
  const accept = useAcceptFriendRequest();
  const [sent, setSent] = useState(already === 'sent');
  const send = useSendFriendRequest(via, name, (r) => {
    if (requestSent(r)) {
      setSent(true);
      onSent?.();
    }
  });
  return (
    <Sheet label={name} onClose={onClose}>
      {(close) => (
        <div className="flex flex-col items-center gap-3 py-2">
          <Avatar photo={avatar.data} name={name} size={64} />
          <h2 className="m-0 text-card-title font-bold">{name}</h2>
          {mutual.data && (
            <p className="m-0 text-center text-caption text-ink-muted">
              {mutualText(mutual.data.names, mutual.data.more)}
            </p>
          )}
          {already === 'friend' ? (
            <p className="m-0 text-caption text-ink-muted">{t('friends.person.known')}</p>
          ) : request ? (
            <Button variant="outline" disabled={accept.isPending} onClick={() => accept.mutate(request, { onSuccess: close })}>
              {t('friends.requests.accept')}
            </Button>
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
