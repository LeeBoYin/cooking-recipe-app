import { useEffect } from 'react';
import { useNavigate } from 'react-router';
import { notificationPath, reactionEmojis } from '@zhusha/core';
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
import { useClearSystemNotifications, useMarkRead, useMarkSeenOnEnter, useNotificationList, useNotificationsLive } from './queries.ts';
import { LoadMore } from '../../ui/LoadMore.tsx';

// 誰：看得到的暱稱，人數比暱稱多就加「等人」，一個都看不到就是「一位朋友」
export function actorLabel(n: Pick<NotificationItem, 'actorNames' | 'actorCount'>): string {
  if (n.actorNames.length === 0) return t('notifications.someone');
  const names = n.actorNames.join('、');
  return n.actorCount > n.actorNames.length ? t('notifications.andOthers', { names }) : names;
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
    case 'thread_reply': return t('notifications.thread_reply', { who, dish });
    case 'comment_reaction': return t('notifications.comment_reaction', { who, dish });
    case 'reaction': {
      const emojis = reactionEmojis(n.reactionKinds);
      return emojis ? t('notifications.reactionWith', { who, dish, emojis }) : t('notifications.reaction', { who, dish });
    }
    case 'invitee_joined': return t('notifications.invitee_joined', { who });
    case 'friend_request': return t('notifications.friend_request', { who });
    case 'look_invite': return t('notifications.look_invite', { who, dish });
    case 'first_share': return t('notifications.first_share', { who, dish });
    // 不寫對方填的名字：那是陌生人能自由輸入的字
    case 'join_request': return t('notifications.join_request');
    case 'feedback_reply': return t('notifications.feedback_reply');
    // 只給系統管理員：幾件事，點了去後台總覽看是哪幾件
    case 'system_alert': return t('notifications.system_alert', { count: n.itemCount });
    case 'seasonal_draft': return t(n.seasonal?.source === 'template' ? 'notifications.seasonal_draft_template' : 'notifications.seasonal_draft', { month: n.seasonal?.month ?? '' });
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
  useClearSystemNotifications();
  const { connected } = useNotificationsLive(true);
  const items = list.data?.pages.flat() ?? [];
  const hasUnread = items.some((n) => !n.read);
  // 12 第三節：第一次看到朋友的回應，問要不要開推播（系統給的通知不算）
  const hasFriendActivity = items.some((n) => n.type !== 'feedback_reply' && n.type !== 'system_alert' && n.type !== 'seasonal_draft' && n.type !== 'join_request' && n.type !== 'first_share');
  const hasCookActivity = items.some((n) => n.type === 'wish_your_cook' || n.type === 'continued_your_cook' || n.type === 'adopted_your_cook');
  useEffect(() => {
    if (hasFriendActivity) void requestPushAsk(hasCookActivity ? 'cook_activity' : 'friend_activity');
  }, [hasFriendActivity, hasCookActivity]);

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
          <ul className="m-0 flex shrink-0 list-none flex-col overflow-hidden rounded-card bg-surface p-0 [&>*+*]:border-t [&>*+*]:border-solid [&>*+*]:border-divider">
            {items.map((n) => (
              <li key={n.id}>
                <button
                  type="button"
                  data-press="fill"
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
          <LoadMore query={list} />
        </div>
      )}
    </SubPage>
  );
}
