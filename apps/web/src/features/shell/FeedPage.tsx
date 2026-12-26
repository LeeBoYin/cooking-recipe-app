import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { useSession } from '../../data/auth.ts';
import { usePhotoUrls } from '../../data/hooks.ts';
import { t } from '../../i18n/index.ts';
import { useScreenReady } from '../../perf/marks.ts';
import { Button } from '../../ui/Button.tsx';
import { FEED_ITEM, FeedSkeleton } from '../../ui/Skeleton.tsx';
import { Wordmark } from '../../ui/Wordmark.tsx';
import { FeedCard, GroupCard } from '../feed/FeedCards.tsx';
import { InviteCard } from '../feed/InviteCard.tsx';
import { PromptCard } from '../feed/PromptCard.tsx';
import { RecapCard } from '../feed/RecapCard.tsx';
import { SuggestionCard } from '../feed/SuggestionCard.tsx';
import { isStaleFeed } from '../feed/lastFeed.ts';
import { groupFeed } from '../feed/feedGroups.ts';
import { feedNewSince } from '../feed/feedNewSince.ts';
import { useGroupBody } from '../feed/groupBody.ts';
import { useFeed, useFeedFresh, useFeedStatus, useMarkFeedSeen, useTrackEndReached } from '../feed/useFeed.ts';
import { useFeedCards } from '../feed/useFeedCards.ts';
import { friendsQueryOptions } from '../friends/queries.ts';
import { useNotificationsLive, useUnreadDot } from '../notifications/queries.ts';
import { startRecord } from '../record/startRecord.ts';
import { BAR_FADE } from './barFade.ts';
import { EmptyState } from './EmptyState.tsx';
import { FeedIllustration } from './illustrations/index.tsx';
import { Icon } from './Icon.tsx';
import { useNavHidden } from './navVisibility.ts';
import { LoadMore } from '../../ui/LoadMore.tsx';
import { backToTop } from '../../ui/PullToRefresh.tsx';
import { useKeepPosition } from '../../ui/useKeepPosition.ts';
import { StatusBarCover } from './StatusBarCover.tsx';
import { usePinnedToast, useToast } from './Toast.tsx';
import { Updating } from './Updating.tsx';

// 動態：自己和朋友的紀錄、分享出去的想做，新的在前（排序規則在資料庫的 feed_page，見 03）。
// 沒有朋友的內容時只有自己的紀錄；往下捲到快到底時自動載入下一頁（無限捲動，LoadMore），看完時顯示「你已經看完朋友最近的分享了」。頂端左邊是字標，右邊是搜尋（階段三才有功能）。
export function FeedPage() {
  const navigate = useNavigate();
  const hidden = useNavHidden();
  const feed = useFeed();
  const { ready } = useNotificationsLive();
  const unread = useUnreadDot(ready);
  const friends = useQuery(friendsQueryOptions);
  const items = feed.data?.pages.flatMap((p) => p.items) ?? [];
  // 時節卡每個人都有：只有它的時候，空畫面的入口照樣顯示
  const hasPosts = items.some((i) => i.kind !== 'seasonal');
  const urls = usePhotoUrls(items.flatMap((i) => (i.kind === 'cook' ? i.photos.map((p) => p.feed_path) : [])));
  const hasFriends = (friends.data?.length ?? 0) > 0;
  // 近況卡片與邀請朋友卡片不擋骨架：動態畫出來那一刻有回來的才放，晚到的不插進已經看得到的內容
  // 上次的動態不等好友名單；畫出來之後也不會再退回骨架
  const first = feed.data?.pages[0];
  const stale = isStaleFeed(first);
  const [drawn, setDrawn] = useState(false);
  // 收合卡片的「新的」要在畫出來那一刻就定下來，所以也等「看到哪裡」
  const status = useFeedStatus();
  const { Body: GroupBody, done: groupBodyDone } = useGroupBody();
  const feedReady = !!feed.data && groupBodyDone && (stale || drawn || (!friends.isPending && !status.isPending));
  if (drawn !== feedReady) setDrawn(feedReady);
  // 重讀上次的動態時，正在看的那張卡片不移動
  const list = useRef<HTMLUListElement>(null);
  useKeepPosition(list, stale);
  useScreenReady('home', feedReady, feed.dataUpdatedAt, friends.dataUpdatedAt);
  // 同一天的分享收成一張（02 G）。好友名單還沒回來時（先畫上次的動態），看動態裡有沒有別人的
  const me = useSession()?.user.id;
  const entries = groupFeed(items, {
    me,
    enabled: !!GroupBody && (friends.data ? hasFriends : items.some((i) => i.kind !== 'seasonal' && i.authorId !== me)),
    seen: feedNewSince(me, status.data?.seen, feedReady),
    // 下一頁讀不到時，先不畫的那幾張也放出來
    next: feed.hasNextPage && !feed.isFetchNextPageError ? (feed.data?.pages.at(-1)?.next ?? null) : null,
  });
  const cards = useFeedCards(feedReady, friends.data ?? [], { fromLast: stale, upToDate: !!first && !stale && !first.held, entries });
  const fresh = useFeedFresh(items, !!feed.data && !stale, first?.held === true || cards.recapWaiting);
  usePinnedToast(
    fresh.hasNew && !stale
      ? {
          message: t('feed.new'),
          action: { label: t('feed.new.load'), onClick: () => fresh.load(cards.recapLate) },
          onDismiss: fresh.dismiss,
        }
      : null,
  );
  useMarkFeedSeen(list, items, feedReady);
  // 重讀上次的動態失敗：內容留著，用下拉重新整理失敗的同一個提示
  const toast = useToast();
  const rereadFailed = first?.last === 'shown' && feed.isError;
  useEffect(() => {
    if (rereadFailed) toast(t('refresh.error'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rereadFailed]);
  const recap = cards.recap;
  const card = cards.people ? <SuggestionCard people={cards.people} />
    : cards.invite ? <InviteCard remaining={cards.invite.remaining} />
    : cards.prompt ? <PromptCard kind={cards.prompt} />
    : null;
  // 邀請卡片在的時候，沒有朋友的「加好友」入口先不顯示，避免重複
  const showAddFriend = !friends.isPending && !hasFriends && !cards.invite;
  const finished = !!feed.data && !stale && hasPosts && !feed.hasNextPage && hasFriends;
  useTrackEndReached(finished);

  const emptyState = (
    <EmptyState
      illustration={<FeedIllustration />}
      title={hasFriends ? undefined : t('feed.empty.title')}
      body={hasFriends ? t('feed.empty.friends') : undefined}
      action={
        <div className="flex flex-col items-center gap-2">
          <Button variant="secondary" onClick={() => startRecord(navigate)}>{t('add.record')}</Button>
          {showAddFriend && <Button variant="secondary" onClick={() => void navigate('/add-friend')}>{t('feed.invite')}</Button>}
        </div>
      }
    />
  );

  return (
    <section>
      {/* 頂端列貼在畫面頂端，和底部分頁列一起收起；收起時狀態列那一段仍用底色蓋住（17 第四節） */}
      <div
        inert={hidden}
        className={`nav-motion ptr-pin select-none sticky top-0 z-20 -mx-4 -mt-[calc(16px+env(safe-area-inset-top))] flex items-center justify-between ${BAR_FADE} px-4 pt-[calc(10px+env(safe-area-inset-top))] pb-2.5 ${hidden ? '-translate-y-full' : ''}`}
      >
        <button
          type="button"
          aria-label={t('wordmark.home')}
          onClick={() => backToTop({ refresh: true })}
          className="flex h-11 items-center border-0 bg-transparent p-0"
        >
          <Wordmark label={t('wordmark.label')} />
        </button>
        <div className="flex items-center">
          <button
            type="button"
            aria-label={t('feed.settings')}
            onClick={() => void navigate('/settings')}
            className="grid size-11 place-items-center border-0 bg-transparent text-ink"
          >
            <Icon name="gear" />
          </button>
          <button
            type="button"
            aria-label={t('notifications.bell')}
            onClick={() => void navigate('/notifications')}
            className="relative grid size-11 place-items-center border-0 bg-transparent text-ink"
          >
            <Icon name="bell" />
            {unread.data && (
              <span
                data-testid="notification-dot"
                aria-label={t('notifications.hasNew')}
                className="absolute top-2.5 right-2.5 size-[9px] rounded-full border-2 border-solid border-bg bg-brand box-content"
              />
            )}
          </button>
        </div>
      </div>
      <StatusBarCover />
      <Updating on={first?.last === 'shown' && feed.isFetching} />
      {feed.isError && !stale ? (
        <p role="alert" className="m-0 pt-6 text-caption text-error">{t('feed.loadError')}</p>
      ) : !feedReady ? (
        <FeedSkeleton />
      ) : items.length === 0 ? (
        <>
        {card}
        {emptyState}
        </>
      ) : (
        <div className="flex flex-col gap-6 pt-2">
          {recap && <RecapCard recap={recap} />}
          {card}
          {/* 一則一段：全寬細線隔開，線的上下各留 20px（17 畫面 1） */}
          <ul ref={list} className="m-0 flex list-none flex-col p-0">
            {entries.map((entry) => (
              // data-posts：這張卡片上有哪幾則（新動態紅點用）
              <li
                key={entry.key}
                data-keep={entry.key}
                data-posts={entry.type === 'single' ? entry.item.postId : entry.items.map((i) => i.postId).join(' ')}
                className={FEED_ITEM}
              >
                {entry.type === 'single' ? <FeedCard item={entry.item} urls={urls.data} /> : GroupBody && (
                  <GroupCard group={entry}>
                    <GroupBody group={entry} urls={urls.data} />
                  </GroupCard>
                )}
              </li>
            ))}
          </ul>
          <LoadMore query={feed} />
          {!hasPosts && !feed.hasNextPage && emptyState}
          {finished && <p className="m-0 py-4 text-center text-caption text-ink-muted">{t('feed.end')}</p>}
          {showAddFriend && hasPosts && (
            <Button variant="secondary" onClick={() => void navigate('/add-friend')}>{t('feed.invite')}</Button>
          )}
        </div>
      )}
    </section>
  );
}
