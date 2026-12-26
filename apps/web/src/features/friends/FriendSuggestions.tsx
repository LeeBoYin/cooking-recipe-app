import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { dismissFriendSuggestion, listFriendSuggestions, type FriendSuggestion } from '../../data/friends.ts';
import { track } from '../../data/track.ts';
import { t } from '../../i18n/index.ts';
import { Button } from '../../ui/Button.tsx';
import { useToast } from '../shell/Toast.tsx';
import { AskCard } from './AskCard.tsx';
import { PersonCard } from './PersonCard.tsx';
import { SUGGESTIONS_KEY } from './queries.ts';
import { requestSent, useSendFriendRequest, type RequestVia } from './useSendFriendRequest.ts';

// 「加好友」頁的「可能認識的人」（02 I）：朋友的朋友，最多 10 位，沒有就不顯示。
// 不顯示人數；共同好友最多寫兩位的名字
export function FriendSuggestions() {
  const suggestions = useQuery({ queryKey: SUGGESTIONS_KEY, queryFn: listFriendSuggestions });
  if (!suggestions.data || suggestions.data.length === 0) return null;
  return (
    <section className="flex flex-col gap-2">
      <h3 className="m-0 text-caption font-bold text-ink-muted">{t('friends.suggestions.title')}</h3>
      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {suggestions.data.map((s) => (
          <li key={s.userId}>
            <SuggestionCard suggestion={s} />
          </li>
        ))}
      </ul>
    </section>
  );
}

// 一位可能認識的人（「加好友」頁與新手引導共用）
export function SuggestionCard({ suggestion, via = 'suggestion', onSent }: { suggestion: FriendSuggestion; via?: RequestVia; onSent?: () => void }) {
  const { userId, displayName } = suggestion;
  const toast = useToast();
  const queryClient = useQueryClient();
  const [sent, setSent] = useState(false);
  const [card, setCard] = useState(false);
  const markSent = () => {
    setSent(true);
    onSent?.();
  };
  const send = useSendFriendRequest(via, displayName, (r) => {
    if (requestSent(r)) markSent();
  });
  const dismiss = useMutation({
    mutationFn: () => dismissFriendSuggestion(userId),
    onSuccess: () => {
      track('friend.suggestion_dismissed');
      toast(t('friends.suggestions.dismissed'));
      void queryClient.invalidateQueries({ queryKey: SUGGESTIONS_KEY });
    },
    onError: () => toast(t('friends.actionFailed')),
  });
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
              <Button variant="muted" aria-label={t('friends.suggestions.dismiss', { name: displayName })} disabled={dismiss.isPending} onClick={() => dismiss.mutate()}>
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
