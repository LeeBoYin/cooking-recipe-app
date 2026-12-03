import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useAvatar } from '../../data/hooks.ts';
import { listFriendRequests, listFriends, respondFriendRequest, type Friend, type FriendRequest } from '../../data/friends.ts';
import { t } from '../../i18n/index.ts';
import { Button } from '../../ui/Button.tsx';
import { ListGroup, ListRow } from '../../ui/ListGroup.tsx';
import { RowsSkeleton } from '../../ui/Skeleton.tsx';
import { Avatar } from '../me/Avatar.tsx';
import { Icon } from '../shell/Icon.tsx';
import { SubPage } from '../shell/SubPage.tsx';
import { useToast } from '../shell/Toast.tsx';
import { FriendSuggestions } from './FriendSuggestions.tsx';
import { PersonSheet } from './PersonSheet.tsx';
import { FRIENDS_KEY, REQUESTS_KEY } from './queries.ts';

type Target = { userId: string; name: string; kind: 'friend' | 'request'; muted: boolean };

// 「我 → 好友」（02 I）：收到的好友邀請、好友清單（頭像、暱稱、最近做的一道菜）、邀請朋友、好友連結與 QR Code、封鎖清單。
// 不顯示好友人數、下廚頻率。
export function FriendsPage() {
  const navigate = useNavigate();
  const friends = useQuery({ queryKey: FRIENDS_KEY, queryFn: listFriends });
  const requests = useQuery({ queryKey: REQUESTS_KEY, queryFn: listFriendRequests });
  const [target, setTarget] = useState<Target | null>(null);

  return (
    <SubPage title={t('friends.title')}>
      <div className="flex flex-col gap-4">
        {requests.data && requests.data.length > 0 && (
          <section className="flex flex-col gap-2">
            <h2 className="m-0 text-caption font-bold text-ink-muted">{t('friends.requests.title')}</h2>
            <ListGroup>
              {requests.data.map((r) => (
                <RequestRow
                  key={r.friendshipId}
                  request={r}
                  onMore={() => setTarget({ userId: r.userId, name: r.displayName, kind: 'request', muted: false })}
                />
              ))}
            </ListGroup>
          </section>
        )}

        <FriendSuggestions />

        <section className="flex flex-col gap-2">
          {friends.isError ? (
            <p role="alert" className="m-0 text-caption text-error">{t('friends.loadError')}</p>
          ) : !friends.data ? (
            <RowsSkeleton />
          ) : friends.data.length === 0 ? (
            <p className="m-0 py-4 text-center text-caption leading-relaxed text-ink-muted">{t('friends.empty')}</p>
          ) : (
            <>
              <h2 className="m-0 text-caption font-bold text-ink-muted">{t('friends.list.title')}</h2>
              <ListGroup>
                {friends.data.map((f) => (
                  <FriendRow
                    key={f.friendId}
                    friend={f}
                    onMore={() => setTarget({ userId: f.friendId, name: f.displayName, kind: 'friend', muted: f.muted })}
                  />
                ))}
              </ListGroup>
            </>
          )}
        </section>

        <ListGroup>
          <ListRow label={t('friends.entry.invite')} icon="people" onClick={() => void navigate('/invite-friends')} />
          <ListRow label={t('friends.entry.link')} icon="link" onClick={() => void navigate('/friend-link')} />
          <ListRow label={t('friends.entry.blocks')} icon="lock" onClick={() => void navigate('/blocks')} />
        </ListGroup>
      </div>
      {target && <PersonSheet {...target} onClose={() => setTarget(null)} />}
    </SubPage>
  );
}

function FriendRow({ friend, onMore }: { friend: Friend; onMore: () => void }) {
  const avatar = useAvatar(friend.friendId);
  return (
    <div className="flex min-h-[64px] items-center gap-3 pl-3">
      <Avatar photo={avatar.data} name={friend.displayName} size={44} />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5 py-2">
        <b className="truncate text-list">{friend.displayName}</b>
        {friend.latestCookTitle && (
          <span className="truncate text-small text-ink-muted">{t('friends.latest', { dish: friend.latestCookTitle })}</span>
        )}
        {friend.muted && <span className="text-small text-ink-muted">{t('friends.mutedTag')}</span>}
      </div>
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
