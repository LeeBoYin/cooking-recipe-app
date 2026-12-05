import { useEffect } from 'react';
import { useNavigate } from 'react-router';
import { notificationPath, REACTION_EMOJI, REACTION_KINDS } from '@zhusha/core';
import type { NotificationItem } from '../../data/notifications.ts';
import { track } from '../../data/track.ts';
import { t } from '../../i18n/index.ts';
import { RelativeTime } from '../../i18n/RelativeTime.tsx';
import { PushCard } from '../../pwa/PushCard.tsx';
import { requestPushAsk } from '../../pwa/pushAsk.ts';
import { Button } from '../../ui/Button.tsx';
import { RowsSkeleton } from '../../ui/Skeleton.tsx';
import { EmptyState } from '../shell/EmptyState.tsx';
import { BellIllustration } from '../shell/illustrations/index.tsx';
import { SubPage } from '../shell/SubPage.tsx';
import { useMarkRead, useMarkSeenOnEnter, useNotificationList, useNotificationsLive } from './queries.ts';

// 誰：看得到的暱稱，人數比暱稱多就加「等人」，一個都看不到就是「一位朋友」
export function actorLabel(n: Pick<NotificationItem, 'actorNames' | 'actorCount'>): string {
  if (n.actorNames.length === 0) return t('notifications.someone');
  const names = n.actorNames.join('、');
  return n.actorCount > n.actorNames.length ? t('notifications.andOthers', { names }) : names;
}

// 反應通知最多列出幾個 emoji，超過的用「…」收尾
const REACTION_EMOJI_MAX = 5;

// 通知裡的反應：照反應列的順序排，不認得的種類略過；沒有就回空字串
export function reactionEmojis(kinds: string[]): string {
  const emojis = REACTION_KINDS.filter((k) => kinds.includes(k)).map((k) => REACTION_EMOJI[k]);
  return emojis.length > REACTION_EMOJI_MAX ? `${emojis.slice(0, REACTION_EMOJI_MAX).join(' ')} …` : emojis.join(' ');
}

export function notificationText(n: NotificationItem): string {
  const who = actorLabel(n);
  // 歡迎卡片沒有菜名
  const dish = n.postTitle ?? t(n.postKind === 'member_joined' ? 'notifications.thisCard' : 'notifications.thisDish');
  switch (n.type) {
    // 想做的動態有人按「我也想做」：post_kind 是 wish；有人想做你的紀錄：post_kind 是 cook
    case 'wish_your_cook': return t(n.postKind === 'wish' ? 'notifications.wish_also' : 'notifications.wish_your_cook', { who, dish });
    case 'continued_your_cook': return t('notifications.continued_your_cook', { who, dish });
    case 'adopted_your_cook': return t('notifications.adopted_your_cook', { who, dish });
    case 'comment': return t('notifications.comment', { who, dish });
    case 'comment_reply': return t('notifications.comment_reply', { who, dish });
    case 'reaction': {
      const emojis = reactionEmojis(n.reactionKinds);
      return emojis ? t('notifications.reactionWith', { who, dish, emojis }) : t('notifications.reaction', { who, dish });
    }
    case 'invitee_joined': return t('notifications.invitee_joined', { who });
    case 'friend_request': return t('notifications.friend_request', { who });
  }
}

// 點了去哪裡：和推播共用 packages/core 的規則（02 K〈點了去哪裡〉）
export function notificationTarget(n: NotificationItem): string {
  return notificationPath(n);
}

// 通知中心（02 K）：新的在前；沒讀的有 brand 圓點，不顯示數字。點一則就標成已讀並前往
export function NotificationsPage() {
  const navigate = useNavigate();
  const list = useNotificationList();
  const markRead = useMarkRead();
  useMarkSeenOnEnter();
  const { connected } = useNotificationsLive(true);
  const items = list.data?.pages.flat() ?? [];
  const hasUnread = items.some((n) => !n.read);
  // 12 第三節：第一次看到有人想做、做了自己的菜，問要不要開推播
  const hasCookActivity = items.some((n) => n.type === 'wish_your_cook' || n.type === 'continued_your_cook' || n.type === 'adopted_your_cook');
  useEffect(() => {
    if (hasCookActivity) void requestPushAsk('cook_activity');
  }, [hasCookActivity]);

  function open(n: NotificationItem) {
    track('notification.opened', { type: n.type });
    if (!n.read) markRead.mutate([n.id]);
    void navigate(notificationTarget(n));
  }

  return (
    <SubPage
      title={t('notifications.title')}
      right={
        hasUnread ? (
          <Button variant="text" disabled={markRead.isPending} onClick={() => markRead.mutate(undefined)}>
            {t('notifications.markAllRead')}
          </Button>
        ) : undefined
      }
    >
      <PushCard />
      {!connected && <p role="status" className="m-0 pb-2 text-caption text-ink-muted">{t('notifications.offline')}</p>}
      {list.isError ? (
        <p role="alert" className="m-0 text-caption text-error">{t('notifications.loadError')}</p>
      ) : !list.data ? (
        <RowsSkeleton />
      ) : items.length === 0 ? (
        <EmptyState illustration={<BellIllustration />} body={t('notifications.empty')} />
      ) : (
        <div className="flex flex-col gap-3">
          <ul className="m-0 flex list-none flex-col overflow-hidden rounded-card bg-surface p-0 [&>*+*]:border-t [&>*+*]:border-solid [&>*+*]:border-divider">
            {items.map((n) => (
              <li key={n.id}>
                <button
                  type="button"
                  onClick={() => open(n)}
                  className="flex min-h-14 w-full items-center gap-3 border-0 bg-transparent px-3 py-2 text-left font-[inherit] text-list text-ink"
                >
                  <span
                    aria-hidden="true"
                    className={`size-2.5 shrink-0 rounded-full ${n.read ? 'bg-transparent' : 'bg-brand'}`}
                  />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className={n.read ? '' : 'font-bold'}>{notificationText(n)}</span>
                    <span className="text-small text-ink-muted">
                      <RelativeTime value={n.updatedAt} />
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {list.hasNextPage && (
            <Button variant="secondary" disabled={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
              {t('feed.more')}
            </Button>
          )}
        </div>
      )}
    </SubPage>
  );
}
