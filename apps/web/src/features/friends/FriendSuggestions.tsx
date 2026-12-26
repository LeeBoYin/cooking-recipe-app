import { useState } from 'react';
import type { FriendSuggestion } from '../../data/friends.ts';
import { t } from '../../i18n/index.ts';
import { Button } from '../../ui/Button.tsx';
import { AskCard } from './AskCard.tsx';
import { PersonCard } from './PersonCard.tsx';
import { useDismissSuggestion } from './useDismissSuggestion.ts';
import { requestSent, useSendFriendRequest, type RequestVia } from './useSendFriendRequest.ts';

// 新手引導「這些人你也認識嗎？」的一位可能認識的人（12 ②）；其他地方用一列一位的 SuggestionRow
export function SuggestionCard({ suggestion, via, onSent }: { suggestion: FriendSuggestion; via: RequestVia; onSent?: () => void }) {
  const { userId, displayName } = suggestion;
  const [sent, setSent] = useState(false);
  const [card, setCard] = useState(false);
  const markSent = () => {
    setSent(true);
    onSent?.();
  };
  const send = useSendFriendRequest(via, displayName, (r) => {
    if (requestSent(r)) markSent();
  });
  const dismiss = useDismissSuggestion();
  return (
    <>
      <AskCard
        userId={userId}
        name={displayName}
        mutuals={suggestion.mutuals}
        more={suggestion.moreMutuals}
        onOpen={() => setCard(true)}
        actions={
          sent ? (
            <span className="text-caption text-ink-muted">{t('friends.suggestions.sent')}</span>
          ) : (
            <>
              <Button variant="muted" aria-label={t('friends.suggestions.dismiss', { name: displayName })} disabled={dismiss.isPending} onClick={() => dismiss.mutate(userId)}>
                {t('feed.welcome.dismiss')}
              </Button>
              <Button variant="outline" disabled={send.isPending} onClick={() => send.mutate(userId)}>
                {t('friends.suggestions.add')}
              </Button>
            </>
          )
        }
      />
      {card && <PersonCard userId={userId} name={displayName} already={sent ? 'sent' : undefined} via={via} onSent={markSent} onClose={() => setCard(false)} />}
    </>
  );
}
