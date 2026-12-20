import { useQuery } from '@tanstack/react-query';
import { listSentFriendRequests, type SentFriendRequest } from '../../data/friends.ts';
import { useAvatar } from '../../data/hooks.ts';
import { t } from '../../i18n/index.ts';
import { ListGroup } from '../../ui/ListGroup.tsx';
import { Avatar } from '../me/Avatar.tsx';
import { SENT_REQUESTS_KEY } from './queries.ts';

// 「加好友」頁的「送出的邀請」（02 I）：還在等回覆的好友邀請，沒有就不顯示
export function SentRequests() {
  const sent = useQuery({ queryKey: SENT_REQUESTS_KEY, queryFn: listSentFriendRequests });
  if (!sent.data || sent.data.length === 0) return null;
  return (
    <section className="flex flex-col gap-2">
      <h3 className="m-0 text-caption font-bold text-ink-muted">{t('friends.sent.title')}</h3>
      <ListGroup>
        {sent.data.map((r) => (
          <SentRow key={r.userId} request={r} />
        ))}
      </ListGroup>
    </section>
  );
}

function SentRow({ request }: { request: SentFriendRequest }) {
  const avatar = useAvatar(request.userId);
  return (
    <div className="flex min-h-[64px] items-center gap-3 px-3">
      <Avatar photo={avatar.data} name={request.displayName} size={44} />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5 py-2">
        <b className="truncate text-list">{request.displayName}</b>
        <span className="text-small text-ink-muted">{t('friends.sent.hint')}</span>
      </div>
    </div>
  );
}
