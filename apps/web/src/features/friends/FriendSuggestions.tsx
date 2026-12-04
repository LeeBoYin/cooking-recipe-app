import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { dismissFriendSuggestion, listFriendSuggestions, type FriendSuggestion } from '../../data/friends.ts';
import { useAvatar } from '../../data/hooks.ts';
import { track } from '../../data/track.ts';
import { t } from '../../i18n/index.ts';
import { Button } from '../../ui/Button.tsx';
import { ListGroup } from '../../ui/ListGroup.tsx';
import { Avatar } from '../me/Avatar.tsx';
import { Icon } from '../shell/Icon.tsx';
import { useToast } from '../shell/Toast.tsx';
import { PersonCard } from './PersonCard.tsx';
import { SUGGESTIONS_KEY } from './queries.ts';
import { requestSent, useSendFriendRequest } from './useSendFriendRequest.ts';

// 「我」的好友區塊裡的「可能認識的人」（02 I）：朋友的朋友，最多 10 位，沒有就不顯示。
// 不顯示人數；共同好友最多寫兩位的名字
export function FriendSuggestions() {
  const suggestions = useQuery({ queryKey: SUGGESTIONS_KEY, queryFn: listFriendSuggestions });
  if (!suggestions.data || suggestions.data.length === 0) return null;
  return (
    <section className="mt-3 flex flex-col gap-2">
      <h3 className="m-0 text-caption font-bold text-ink-muted">{t('friends.suggestions.title')}</h3>
      <ListGroup>
        {suggestions.data.map((s) => (
          <SuggestionRow key={s.userId} suggestion={s} />
        ))}
      </ListGroup>
    </section>
  );
}

function SuggestionRow({ suggestion }: { suggestion: FriendSuggestion }) {
  const { userId, displayName } = suggestion;
  const avatar = useAvatar(userId);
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
  const names = suggestion.mutualNames.join('、');
  return (
    <div className="flex min-h-[64px] items-center gap-3 pl-3">
      <button type="button" onClick={() => setCard(true)} className="flex min-w-0 flex-1 items-center gap-3 border-0 bg-transparent p-0 text-left text-ink">
        <Avatar photo={avatar.data} name={displayName} size={44} />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5 py-2">
          <b className="truncate text-list">{displayName}</b>
          <span className="truncate text-small text-ink-muted">
            {t(suggestion.moreMutuals ? 'friends.suggestions.mutualMore' : 'friends.suggestions.mutual', { names })}
          </span>
        </span>
      </button>
      {sent ? (
        <span className="text-caption text-ink-muted">{t('friends.suggestions.sent')}</span>
      ) : (
        <Button variant="outline" disabled={send.isPending} onClick={() => send.mutate(userId)}>
          {t('friends.suggestions.add')}
        </Button>
      )}
      <button
        type="button"
        aria-label={t('friends.suggestions.dismiss', { name: displayName })}
        disabled={dismiss.isPending}
        onClick={() => dismiss.mutate()}
        className="grid size-12 shrink-0 place-items-center border-0 bg-transparent text-ink-muted"
      >
        <Icon name="close" size={20} />
      </button>
      {card && <PersonCard userId={userId} name={displayName} already={sent ? 'sent' : undefined} via="suggestion" onSent={() => setSent(true)} onClose={() => setCard(false)} />}
    </div>
  );
}
