import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { useAvatar, usePhotoUrls } from '../../data/hooks.ts';
import { listFriendSuggestions, listSentFriendRequests, type FriendCard, type FriendCardLine, type FriendRequest } from '../../data/friends.ts';
import { t } from '../../i18n/index.ts';
import { Button } from '../../ui/Button.tsx';
import { ListGroup, ListRow } from '../../ui/ListGroup.tsx';
import { FriendCardsSkeleton } from '../../ui/Skeleton.tsx';
import { JoinRequests } from '../invite/JoinRequests.tsx';
import { useJoinRequests } from '../invite/useJoinRequests.ts';
import { Avatar } from '../me/Avatar.tsx';
import { DishThumb } from '../shell/DishThumb.tsx';
import { EmptyState } from '../shell/EmptyState.tsx';
import { Icon } from '../shell/Icon.tsx';
import { FriendsIllustration } from '../shell/illustrations/index.tsx';
import { AskCard } from './AskCard.tsx';
import { PersonCard } from './PersonCard.tsx';
import { PersonSheet } from './PersonSheet.tsx';
import { SuggestionRow } from './SuggestionRow.tsx';
import { joinedText, lineMeta, linePath, lineThumb } from './friendCardLines.ts';
import { useAcceptFriendRequest } from './useAcceptFriendRequest.ts';
import { useFriendRequests } from './useFriendRequests.ts';
import { useSeeSuggestions } from './useNewSuggestions.ts';
import { friendCardsQueryOptions, SENT_REQUESTS_KEY, SUGGESTIONS_KEY } from './queries.ts';

type Target = { userId: string; friendshipId?: string; name: string; kind: 'friend' | 'request'; muted: boolean; lookMuted: boolean };

// 可能認識的人先列幾位（資料庫的 has_new_suggestions 只看這幾位），按「看全部」在原地展開
const SUGGESTIONS_SHOWN = 3;

// 「我和朋友」頁的好友區塊（02 I）：加好友；要回應的在前（好友邀請、有人想加入煮啥），再來是可能認識的人、送出的邀請的入口、朋友卡片。
// 沒有內容的那一塊不顯示。
// 不顯示好友人數、下廚頻率。
export function FriendsSection() {
  const navigate = useNavigate();
  // 紀錄、想做都會讓摘要變：每次打開「我和朋友」頁都重讀（先用快取畫出來），下拉重新整理也會重讀
  const friends = useQuery({ ...friendCardsQueryOptions, staleTime: 0 });
  const requests = useFriendRequests();
  const sent = useQuery({ queryKey: SENT_REQUESTS_KEY, queryFn: listSentFriendRequests });
  const suggestions = useQuery({ queryKey: SUGGESTIONS_KEY, queryFn: listFriendSuggestions });
  const joins = useJoinRequests();
  const [target, setTarget] = useState<Target | null>(null);

  // 等這幾塊都讀完才畫卡片，不會晚到把卡片往下推
  const people = suggestions.data ?? [];
  const hasSent = (sent.data?.length ?? 0) > 0;
  const hasRequests = (requests.data?.length ?? 0) > 0;
  const hasJoins = (joins.data?.length ?? 0) > 0;
  const [showAll, setShowAll] = useState(false);
  const othersPending = sent.isPending || suggestions.isPending || joins.isPending;
  const newPeople = useSeeSuggestions(!othersPending && !suggestions.isFetching);

  return (
    <section id="friends" aria-labelledby="friends-heading" className="flex scroll-mt-4 flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <h2 id="friends-heading" className="m-0 text-bar font-bold">{t('friends.title')}</h2>
        <Button variant="outline" size="md" onClick={() => void navigate('/add-friend')}>{t('friends.add')}</Button>
      </div>

      {hasRequests && (
        <Block title={t('friends.requests.title')} bell>
          <ul className="m-0 flex list-none flex-col gap-3 p-0">
            {requests.data?.map((r) => (
              <li key={r.friendshipId}>
                <RequestCard
                  request={r}
                  onMore={() => setTarget({ userId: r.userId, friendshipId: r.friendshipId, name: r.displayName, kind: 'request', muted: false, lookMuted: false })}
                />
              </li>
            ))}
          </ul>
        </Block>
      )}

      {!othersPending && hasJoins && (
        <Block title={t('friends.joins')} bell>
          <JoinRequests onInvited={(id) => void navigate('/add-friend#add-new', { state: { openInvite: id } })} />
        </Block>
      )}

      {!othersPending && people.length > 0 && (
        <Block title={t('friends.suggestions.title')} bell={newPeople}>
          <ListGroup>
            {people.slice(0, showAll ? undefined : SUGGESTIONS_SHOWN).map((p) => (
              <div key={p.userId} className="px-3">
                <SuggestionRow person={p} via="suggestion" dismissible />
              </div>
            ))}
            {!showAll && people.length > SUGGESTIONS_SHOWN && <ListRow label={t('friends.suggestions.all')} onClick={() => setShowAll(true)} />}
          </ListGroup>
        </Block>
      )}

      {!othersPending && hasSent && (
        <div className="mt-3">
          <ListGroup>
            <ListRow chevron label={t('friends.sent.title')} onClick={() => void navigate('/add-friend')} />
          </ListGroup>
        </div>
      )}

      {/* 上面有別的區塊時，卡片才需要小標題把自己分出來 */}
      {(hasRequests || (!othersPending && (hasJoins || people.length > 0 || hasSent))) && (
        <h3 className="m-0 mt-3 text-caption font-bold text-ink-muted">{t('friends.list.title')}</h3>
      )}
      {friends.isError && !friends.data ? (
        <p role="alert" className="m-0 text-caption text-error">{t('friends.loadError')}</p>
      ) : !friends.data || othersPending ? (
        <FriendCardsSkeleton />
      ) : friends.data.length === 0 ? (
        <EmptyState illustration={<FriendsIllustration />} body={t('friends.empty')} compact />
      ) : (
        <FriendCards
          cards={friends.data}
          onMore={(f) => setTarget({ userId: f.friendId, name: f.displayName, kind: 'friend', muted: f.muted, lookMuted: f.lookMuted })}
        />
      )}
      {target && <PersonSheet {...target} onClose={() => setTarget(null)} />}
    </section>
  );
}

// 一塊一個小標題。bell：品牌色的鈴鐺，和底部列「我和朋友」圖示上的紅點是同一件事
function Block({ title, bell, children }: { title: string; bell: boolean; children: ReactNode }) {
  return (
    <div className="mt-3 flex flex-col gap-2">
      <h3 className="m-0 flex items-center gap-1.5 text-caption font-bold text-ink-muted">
        {bell && <span className="text-brand"><Icon name="bell" size={16} /></span>}
        {title}
      </h3>
      {children}
    </div>
  );
}

function FriendCards({ cards, onMore }: { cards: FriendCard[]; onMore: (f: FriendCard) => void }) {
  const urls = usePhotoUrls(
    cards.flatMap((c) => c.lines.map((l) => lineThumb(l).item.thumbPath)).filter((p): p is string => p !== null),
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

// 一位好友一張：上面頭像、暱稱、一句自我介紹（沒寫時是加入煮啥的時間）；一條分隔線；下面 0～2 行摘要（他最近的兩件事）
function FriendCardView({ card, urls, onMore }: { card: FriendCard; urls: Record<string, string> | undefined; onMore: () => void }) {
  const avatar = useAvatar(card.friendId);
  const intro = card.bio ?? (card.joinedAt ? joinedText(card.joinedAt) : null);
  return (
    <div className="flex flex-col rounded-card bg-surface">
      <div className="flex items-center gap-1 pl-3 pr-2">
        <Link to={`/people/${card.friendId}`} className="flex min-w-0 flex-1 items-center gap-3 py-3 text-ink no-underline">
          <Avatar photo={avatar.data} name={card.displayName} size={56} />
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <b className="truncate text-body">{card.displayName}</b>
            {intro && <span className="line-clamp-2 break-words text-small text-ink-muted">{intro}</span>}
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
        <ul className="mx-3 my-0 flex list-none flex-col border-0 border-t border-solid border-divider px-0 py-1.5">
          {card.lines.map((line, i) => (
            <li key={i}>
              <CardLine name={card.displayName} line={line} urls={urls} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// 第一行小字是關係與日期，第二行是菜名。
// 40px 照片左右各空 8px，和 56px 的頭像同寬：照片對齊頭像的中心，文字切齊上面的名字
function CardLine({ name, line, urls }: { name: string; line: FriendCardLine; urls: Record<string, string> | undefined }) {
  const meta = lineMeta(line);
  const thumb = lineThumb(line);
  return (
    <Link
      to={linePath(line)}
      aria-label={t('friends.card.lineLabel', { name, relation: meta, dish: line.dishName })}
      className="flex min-h-12 items-center gap-3 py-2 text-ink no-underline"
    >
      <DishThumb item={thumb.item} urls={urls} icon={thumb.icon} className="mx-2 size-10 rounded-thumb" />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-small text-ink-muted">{meta}</span>
        <b className="truncate text-list">{line.dishName}</b>
      </span>
    </Link>
  );
}

function RequestCard({ request, onMore }: { request: FriendRequest; onMore: () => void }) {
  const accept = useAcceptFriendRequest();
  const [card, setCard] = useState(false);
  return (
    <>
      <AskCard
        userId={request.userId}
        name={request.displayName}
        mutuals={request.mutuals}
        more={request.moreMutuals}
        hint={t('friends.requests.hint')}
        onOpen={() => setCard(true)}
        corner={
          <button
            type="button"
            aria-label={t('friends.more', { name: request.displayName })}
            onClick={onMore}
            className="grid size-12 shrink-0 place-items-center border-0 bg-transparent text-ink"
          >
            <Icon name="more" size={22} />
          </button>
        }
        actions={
          <Button variant="outline" disabled={accept.isPending} onClick={() => accept.mutate(request)}>
            {t('friends.requests.accept')}
          </Button>
        }
      />
      {card && <PersonCard userId={request.userId} name={request.displayName} onClose={() => setCard(false)} />}
    </>
  );
}
