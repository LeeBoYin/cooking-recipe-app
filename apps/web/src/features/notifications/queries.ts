import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { currentUserId } from '../../data/account.ts';
import { FRIENDS_KEY } from '../friends/queries.ts';
import {
  NOTIFICATIONS_PAGE_SIZE,
  hasUnreadNotifications,
  listNotifications,
  markNotificationsSeen,
  markNotificationsRead,
  subscribeNotifications,
} from '../../data/notifications.ts';
import { clearSystemNotifications } from '../../pwa/systemNotifications.ts';

export const NOTIFICATIONS_KEY = ['notifications'] as const;
export const UNREAD_KEY = ['notifications-unread'] as const;

// Realtime 這麼久還沒回應就先讀紅點，不讓它跟著等
const LIVE_WAIT_MS = 2000;
// 補讀時，這麼短時間內讀過的好友名單不用再讀
const JUST_READ_MS = 10_000;

// ready 給 useNotificationsLive 的結果：等訂閱有回應才讀，讀一次就不會漏掉讀取和訂閱之間的通知
export function useUnreadDot(ready: boolean) {
  return useQuery({ queryKey: UNREAD_KEY, queryFn: hasUnreadNotifications, staleTime: 0, enabled: ready });
}

// 停在通知頁時（包含從背景回來），通知列裡的推播一起清掉
export function useClearSystemNotifications() {
  useEffect(() => {
    const clear = () => {
      if (document.visibilityState === 'visible') void clearSystemNotifications();
    };
    clear();
    document.addEventListener('visibilitychange', clear);
    return () => document.removeEventListener('visibilitychange', clear);
  }, []);
}

// 進通知頁就呼叫一次：圓點消失
export function useMarkSeenOnEnter() {
  const queryClient = useQueryClient();
  useEffect(() => {
    void markNotificationsSeen()
      .then(() => queryClient.invalidateQueries({ queryKey: UNREAD_KEY }))
      .catch(() => undefined);
  }, [queryClient]);
}

export function useNotificationList() {
  return useInfiniteQuery({
    queryKey: NOTIFICATIONS_KEY,
    // 通知每次打開都讀新的（Realtime 斷線時才不會看到舊的）
    staleTime: 0,
    queryFn: ({ pageParam }) => listNotifications(pageParam),
    initialPageParam: undefined as { updatedAt: string; id: string } | undefined,
    getNextPageParam: (last) =>
      last.length < NOTIFICATIONS_PAGE_SIZE ? undefined : { updatedAt: last[last.length - 1]!.updatedAt, id: last[last.length - 1]!.id },
  });
}

export function useMarkRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (ids?: string[]) => markNotificationsRead(ids),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: NOTIFICATIONS_KEY });
      void queryClient.invalidateQueries({ queryKey: UNREAD_KEY });
    },
  });
}

// Realtime：有變動就重讀圓點與清單。回傳是不是連著（斷線只顯示提示，不做離線），和是不是可以讀紅點了
// viewing 為 true（在通知頁）時，收到新通知也算看過，圓點不會又亮起來
export function useNotificationsLive(viewing = false): { connected: boolean; ready: boolean } {
  const queryClient = useQueryClient();
  const [connected, setConnected] = useState(true);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const fallback = setTimeout(() => setReady(true), LIVE_WAIT_MS);
    let off: (() => void) | undefined;
    let cancelled = false;
    void currentUserId()
      .then((userId) => {
        if (cancelled) return;
        off = subscribeNotifications(
          userId,
          (catchUp) => {
            void queryClient.invalidateQueries({ queryKey: NOTIFICATIONS_KEY });
            // 好友接受邀請等也會發通知：好友名單跟著重讀。剛連上的補讀，略過正在讀或剛讀好的
            void queryClient.invalidateQueries({
              queryKey: FRIENDS_KEY,
              predicate: (q) => !catchUp || (q.state.fetchStatus !== 'fetching' && Date.now() - q.state.dataUpdatedAt > JUST_READ_MS),
            });
            if (viewing) {
              void markNotificationsSeen()
                .catch(() => undefined)
                .then(() => queryClient.invalidateQueries({ queryKey: UNREAD_KEY }));
            } else {
              void queryClient.invalidateQueries({ queryKey: UNREAD_KEY });
            }
          },
          (on) => {
            setConnected(on);
            setReady(true);
          },
        );
      })
      .catch(() => {
        setConnected(false);
        setReady(true);
      });
    return () => {
      cancelled = true;
      clearTimeout(fallback);
      off?.();
    };
  }, [queryClient, viewing]);
  return { connected, ready };
}
