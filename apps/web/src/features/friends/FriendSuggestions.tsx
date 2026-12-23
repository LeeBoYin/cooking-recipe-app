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
import { requestSent, useSendFriendRequest } from './useSendFriendRequest.ts';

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

function SuggestionCard({ suggestion }: { suggestion: FriendSuggestion }) {
  const { userId, displayName } = suggestion;
  const toast = useToast();
  const queryClient = useQueryClient();
  const [sent, setSent] = useState(false);
  const [card, setCard] = useState(false);
  const send = useSendFriendRequest('suggestion', displayName, (r) => {
    if (requestSent(r)) setSent(true);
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
      {card && <PersonCard userId={userId} name={displayName} already={sent ? 'sent' : undefined} via="suggestion" onSent={() => setSent(true)} onClose={() => setCard(false)} />}
    </>
  );
}
