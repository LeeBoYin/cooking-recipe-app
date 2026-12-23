import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { listSentFriendRequests, type SentFriendRequest } from '../../data/friends.ts';
import { t } from '../../i18n/index.ts';
import { AskCard } from './AskCard.tsx';
import { PersonCard } from './PersonCard.tsx';
import { SENT_REQUESTS_KEY } from './queries.ts';

// 「加好友」頁的「送出的邀請」（02 I）：還在等回覆的好友邀請，沒有就不顯示
export function SentRequests() {
  const sent = useQuery({ queryKey: SENT_REQUESTS_KEY, queryFn: listSentFriendRequests });
  if (!sent.data || sent.data.length === 0) return null;
  return (
    <section className="flex flex-col gap-2">
      <h3 className="m-0 text-caption font-bold text-ink-muted">{t('friends.sent.title')}</h3>
      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {sent.data.map((r) => (
          <li key={r.userId}>
            <SentCard request={r} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function SentCard({ request }: { request: SentFriendRequest }) {
  const [card, setCard] = useState(false);
  return (
    <>
      <AskCard
        userId={request.userId}
        name={request.displayName}
        mutuals={request.mutuals}
        more={request.moreMutuals}
        onOpen={() => setCard(true)}
        actions={<span className="text-caption text-ink-muted">{t('friends.sent.hint')}</span>}
      />
      {card && <PersonCard userId={request.userId} name={request.displayName} already="sent" onClose={() => setCard(false)} />}
    </>
  );
}
