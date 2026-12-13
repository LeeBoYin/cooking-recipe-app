import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useAvatar } from '../../data/hooks.ts';
import { listFriendRequests, listFriendSuggestions, listFriends, listSentFriendRequests, respondFriendRequest, type Friend, type FriendRequest, type SentFriendRequest } from '../../data/friends.ts';
import { t } from '../../i18n/index.ts';
import { Button } from '../../ui/Button.tsx';
import { ListGroup } from '../../ui/ListGroup.tsx';
import { RowsSkeleton } from '../../ui/Skeleton.tsx';
import { Avatar } from '../me/Avatar.tsx';
import { EmptyState } from '../shell/EmptyState.tsx';
import { Icon } from '../shell/Icon.tsx';
import { FriendsIllustration } from '../shell/illustrations/index.tsx';
import { useToast } from '../shell/Toast.tsx';
import { FriendSuggestions } from './FriendSuggestions.tsx';
import { PersonSheet } from './PersonSheet.tsx';
import { FRIENDS_KEY, REQUESTS_KEY, SENT_REQUESTS_KEY, SUGGESTIONS_KEY } from './queries.ts';

type Target = { userId: string; name: string; kind: 'friend' | 'request'; muted: boolean; lookMuted: boolean };

// 「我」頁的好友區塊（02 I）：加好友、收到的好友邀請、送出的邀請、可能認識的人、好友清單（頭像、暱稱、最近做的一道菜）。
// 不顯示好友人數、下廚頻率。
export function FriendsSection() {
  const navigate = useNavigate();
  const friends = useQuery({ queryKey: FRIENDS_KEY, queryFn: listFriends });
  const requests = useQuery({ queryKey: REQUESTS_KEY, queryFn: listFriendRequests });
  const suggestions = useQuery({ queryKey: SUGGESTIONS_KEY, queryFn: listFriendSuggestions });
  const sent = useQuery({ queryKey: SENT_REQUESTS_KEY, queryFn: listSentFriendRequests });
  const [target, setTarget] = useState<Target | null>(null);
  // 上面還有「好友邀請」「送出的邀請」或「可能認識的人」時，好友清單才需要小標題把自己分出來
  const hasOtherGroups = [requests, sent, suggestions].some((q) => (q.data?.length ?? 0) > 0);

  return (
    <section id="friends" aria-labelledby="friends-heading" className="flex scroll-mt-4 flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <h2 id="friends-heading" className="m-0 text-bar font-bold">{t('friends.title')}</h2>
        <Button variant="outline" size="md" onClick={() => void navigate('/add-friend')}>{t('friends.add')}</Button>
      </div>

      {requests.data && requests.data.length > 0 && (
        <div className="mt-3 flex flex-col gap-2">
          <h3 className="m-0 text-caption font-bold text-ink-muted">{t('friends.requests.title')}</h3>
          <ListGroup>
            {requests.data.map((r) => (
              <RequestRow
                key={r.friendshipId}
                request={r}
                onMore={() => setTarget({ userId: r.userId, name: r.displayName, kind: 'request', muted: false, lookMuted: false })}
              />
            ))}
          </ListGroup>
        </div>
      )}

      {sent.data && sent.data.length > 0 && (
        <div className="mt-3 flex flex-col gap-2">
          <h3 className="m-0 text-caption font-bold text-ink-muted">{t('friends.sent.title')}</h3>
          <ListGroup>
            {sent.data.map((r) => (
              <SentRow key={r.userId} request={r} />
            ))}
          </ListGroup>
        </div>
      )}

      <FriendSuggestions />

      <div className="mt-3 flex flex-col gap-2">
        {hasOtherGroups && <h3 className="m-0 text-caption font-bold text-ink-muted">{t('friends.list.title')}</h3>}
        {friends.isError ? (
          <p role="alert" className="m-0 text-caption text-error">{t('friends.loadError')}</p>
        ) : !friends.data ? (
          <RowsSkeleton />
        ) : friends.data.length === 0 ? (
          <EmptyState illustration={<FriendsIllustration />} body={t('friends.empty')} compact />
        ) : (
          <ListGroup>
            {friends.data.map((f) => (
              <FriendRow
                key={f.friendId}
                friend={f}
                onMore={() => setTarget({ userId: f.friendId, name: f.displayName, kind: 'friend', muted: f.muted, lookMuted: f.lookMuted })}
              />
            ))}
          </ListGroup>
        )}
      </div>
      {target && <PersonSheet {...target} onClose={() => setTarget(null)} />}
    </section>
  );
}

function FriendRow({ friend, onMore }: { friend: Friend; onMore: () => void }) {
  const avatar = useAvatar(friend.friendId);
  return (
    <div className="flex min-h-[64px] items-center gap-3 pl-3">
      <Link to={`/people/${friend.friendId}`} className="flex min-h-[64px] min-w-0 flex-1 items-center gap-3 text-ink no-underline">
        <Avatar photo={avatar.data} name={friend.displayName} size={44} />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5 py-2">
          <b className="truncate text-list">{friend.displayName}</b>
          {friend.latestCookTitle && (
            <span className="truncate text-small text-ink-muted">{t('friends.latest', { dish: friend.latestCookTitle })}</span>
          )}
          {friend.muted && <span className="text-small text-ink-muted">{t('friends.mutedTag')}</span>}
        </span>
      </Link>
      <button
        type="button"
        aria-label={t('friends.more', { name: friend.displayName })}
        onClick={onMore}
        className="grid size-12 shrink-0 place-items-center border-0 bg-transparent text-ink"
      >
        <Icon name="more" size={22} />
      </button>
    </div>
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

function RequestRow({ request, onMore }: { request: FriendRequest; onMore: () => void }) {
  const avatar = useAvatar(request.userId);
  const toast = useToast();
  const queryClient = useQueryClient();
  const respond = useMutation({
    mutationFn: (accept: boolean) => respondFriendRequest(request.friendshipId, accept),
    onSuccess: (result) => {
      toast(t(result === 'accepted' ? 'friends.requests.accepted' : result === 'declined' ? 'friends.requests.declined' : 'friends.requests.gone', { name: request.displayName }));
      void queryClient.invalidateQueries({ queryKey: FRIENDS_KEY });
      void queryClient.invalidateQueries({ queryKey: REQUESTS_KEY });
    },
    onError: () => toast(t('friends.actionFailed')),
  });
  return (
    <div className="flex min-h-[64px] items-center gap-3 pl-3">
      <Avatar photo={avatar.data} name={request.displayName} size={44} />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5 py-2">
        <b className="truncate text-list">{request.displayName}</b>
        <span className="text-small text-ink-muted">{t('friends.requests.hint')}</span>
      </div>
      <Button variant="outline" disabled={respond.isPending} onClick={() => respond.mutate(true)}>
        {t('friends.requests.accept')}
      </Button>
      <Button variant="text" disabled={respond.isPending} onClick={() => respond.mutate(false)}>
        {t('friends.requests.decline')}
      </Button>
      <button
        type="button"
        aria-label={t('friends.more', { name: request.displayName })}
        onClick={onMore}
        className="grid size-12 shrink-0 place-items-center border-0 bg-transparent text-ink"
      >
        <Icon name="more" size={22} />
      </button>
    </div>
  );
}
