import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useAvatar, usePhotoUrls } from '../../data/hooks.ts';
import { listFriendRequests, listSentFriendRequests, respondFriendRequest, type FriendCard, type FriendCardLine, type FriendRequest, type SentFriendRequest } from '../../data/friends.ts';
import { t } from '../../i18n/index.ts';
import { Button } from '../../ui/Button.tsx';
import { ListGroup } from '../../ui/ListGroup.tsx';
import { FriendCardsSkeleton } from '../../ui/Skeleton.tsx';
import { Avatar } from '../me/Avatar.tsx';
import { DishThumb } from '../shell/DishThumb.tsx';
import { EmptyState } from '../shell/EmptyState.tsx';
import { Icon } from '../shell/Icon.tsx';
import { FriendsIllustration } from '../shell/illustrations/index.tsx';
import { useToast } from '../shell/Toast.tsx';
import { FriendSuggestions } from './FriendSuggestions.tsx';
import { PersonSheet } from './PersonSheet.tsx';
import { lineMeta, linePath, lineThumbs } from './friendCardLines.ts';
import { FRIENDS_KEY, friendCardsQueryOptions, REQUESTS_KEY, SENT_REQUESTS_KEY } from './queries.ts';

type Target = { userId: string; name: string; kind: 'friend' | 'request'; muted: boolean; lookMuted: boolean };

// 「我和朋友」頁的好友區塊（02 I）：加好友、收到的好友邀請、送出的邀請、可能認識的人、好友清單（頭像、暱稱、最近做的一道菜）。
// 不顯示好友人數、下廚頻率。
export function FriendsSection() {
  const navigate = useNavigate();
  // 紀錄、想做都會讓摘要變：每次打開「我和朋友」頁都重讀（先用快取畫出來），下拉重新整理也會重讀
  const friends = useQuery({ ...friendCardsQueryOptions, staleTime: 0 });
  const requests = useQuery({ queryKey: REQUESTS_KEY, queryFn: listFriendRequests });
  const sent = useQuery({ queryKey: SENT_REQUESTS_KEY, queryFn: listSentFriendRequests });
  const [target, setTarget] = useState<Target | null>(null);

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

      {/* 上面有收到的好友邀請時，卡片才需要小標題把自己分出來 */}
      {(requests.data?.length ?? 0) > 0 && <h3 className="m-0 mt-3 text-caption font-bold text-ink-muted">{t('friends.list.title')}</h3>}
      {friends.isError ? (
        <p role="alert" className="m-0 text-caption text-error">{t('friends.loadError')}</p>
      ) : !friends.data ? (
        <FriendCardsSkeleton />
      ) : friends.data.length === 0 ? (
        <EmptyState illustration={<FriendsIllustration />} body={t('friends.empty')} compact />
      ) : (
        <FriendCards
          cards={friends.data}
          onMore={(f) => setTarget({ userId: f.friendId, name: f.displayName, kind: 'friend', muted: f.muted, lookMuted: f.lookMuted })}
        />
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

      {target && <PersonSheet {...target} onClose={() => setTarget(null)} />}
    </section>
  );
}

function FriendCards({ cards, onMore }: { cards: FriendCard[]; onMore: (f: FriendCard) => void }) {
  const urls = usePhotoUrls(
    cards.flatMap((c) => c.lines.flatMap((l) => lineThumbs(l).map((x) => x.item.thumbPath))).filter((p): p is string => p !== null),
  );
  return (
    <ul className="m-0 flex list-none flex-col gap-3 p-0">
      {cards.map((c) => (
        <li key={c.friendId}>
          <FriendCardView card={c} urls={urls.data} onMore={() => onMore(c)} />
        </li>
      ))}
    </ul>
  );
}

// 一位好友一張：上面頭像、暱稱、一句自我介紹；下面 0～2 行摘要（你們之間、他的近況）
function FriendCardView({ card, urls, onMore }: { card: FriendCard; urls: Record<string, string> | undefined; onMore: () => void }) {
  const avatar = useAvatar(card.friendId);
  return (
    <div className="flex flex-col rounded-card bg-surface">
      <div className="flex min-h-[64px] items-center gap-1 pl-3">
        <Link to={`/people/${card.friendId}`} className="flex min-h-[64px] min-w-0 flex-1 items-center gap-3 text-ink no-underline">
          <Avatar photo={avatar.data} name={card.displayName} size={44} />
          <span className="flex min-w-0 flex-1 flex-col gap-0.5 py-2">
            <b className="truncate text-list">{card.displayName}</b>
            {card.bio && <span className="line-clamp-2 break-words text-small text-ink-muted">{card.bio}</span>}
            {card.muted && <span className="text-small text-ink-muted">{t('friends.mutedTag')}</span>}
          </span>
        </Link>
        <button
          type="button"
          aria-label={t('friends.more', { name: card.displayName })}
          onClick={onMore}
          className="grid size-12 shrink-0 place-items-center border-0 bg-transparent text-ink"
        >
          <Icon name="more" size={22} />
        </button>
      </div>
      {card.lines.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-1 px-3 pb-3 pt-0">
          {card.lines.map((line, i) => (
            <li key={i}>
              <CardLine friendId={card.friendId} name={card.displayName} line={line} urls={urls} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function CardLine({ friendId, name, line, urls }: { friendId: string; name: string; line: FriendCardLine; urls: Record<string, string> | undefined }) {
  const meta = lineMeta(line);
  const thumbs = lineThumbs(line);
  return (
    <Link
      to={linePath(friendId, line)}
      aria-label={t('friends.card.lineLabel', { name, dish: line.dishName, relation: meta.text })}
      className="flex min-h-12 items-center gap-3 text-ink no-underline"
    >
      <span className="flex shrink-0 gap-1">
        {thumbs.map((x, i) => (
          <DishThumb key={i} item={x.item} urls={urls} icon={x.icon} className="size-12 rounded-thumb" />
        ))}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <b className="truncate text-list">{line.dishName}</b>
        <span className="truncate text-small text-ink-muted">{meta.text}</span>
      </span>
    </Link>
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
