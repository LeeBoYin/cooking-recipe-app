import { useState } from 'react';
import type { FriendSuggestion } from '../../data/friends.ts';
import { useAvatar } from '../../data/hooks.ts';
import { t } from '../../i18n/index.ts';
import { Button } from '../../ui/Button.tsx';
import { IconButton } from '../../ui/IconButton.tsx';
import { Avatar } from '../me/Avatar.tsx';
import { MutualLine } from './MutualLine.tsx';
import { PersonCard } from './PersonCard.tsx';
import { useDismissSuggestion } from './useDismissSuggestion.ts';
import { requestSent, useSendFriendRequest, type RequestVia } from './useSendFriendRequest.ts';

// 一位可能認識的人一列（動態的推薦小卡、「我和朋友」頁共用）：點頭像或名字開個人小卡，右邊「加好友」。
// dismissible：最右邊多一顆 ✕「不認識」（只有「我和朋友」頁）
export function SuggestionRow({ person, via, dismissible = false }: { person: FriendSuggestion; via: RequestVia; dismissible?: boolean }) {
  const { userId, displayName } = person;
  const avatar = useAvatar(userId);
  const [sent, setSent] = useState(false);
  const [open, setOpen] = useState(false);
  const dismiss = useDismissSuggestion();
  const send = useSendFriendRequest(via, displayName, (r) => {
    if (requestSent(r)) setSent(true);
  });
  return (
    <div className="flex items-center gap-3">
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex min-h-14 min-w-0 flex-1 items-center gap-3 border-0 bg-transparent px-0 py-2 text-left text-ink"
      >
        <Avatar photo={avatar.data} name={displayName} size={40} />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <b className="truncate text-list">{displayName}</b>
          <MutualLine mutuals={person.mutuals} more={person.moreMutuals} />
        </span>
      </button>
      {sent ? (
        <span className="shrink-0 text-caption text-ink-muted">{t('friends.suggestions.sent')}</span>
      ) : (
        <Button
          variant="outline"
          className="shrink-0"
          aria-label={t('friends.suggestions.addName', { name: displayName })}
          disabled={send.isPending}
          onClick={() => send.mutate(userId)}
        >
          {t('friends.suggestions.add')}
        </Button>
      )}
      {dismissible && !sent && (
        <IconButton icon="close" size={18} className="-ml-2 -mr-2" label={t('friends.suggestions.dismiss', { name: displayName })} disabled={dismiss.isPending} onClick={() => dismiss.mutate(userId)} />
      )}
      {open && (
        <PersonCard userId={userId} name={displayName} already={sent ? 'sent' : undefined} via={via} onSent={() => setSent(true)} onClose={() => setOpen(false)} />
      )}
    </div>
  );
}
