import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { getMySettings } from '../../data/account.ts';
import { queryKeys, SETTINGS_STALE_MS } from '../../data/hooks.ts';
import { listFriends } from '../../data/friends.ts';
import { BOOT_STALE_MS, feedQueryOptions } from '../feed/useFeed.ts';
import { FRIENDS_KEY } from '../friends/queries.ts';

// 登入狀態一還原就同時開始讀設定、動態、好友：原本是設定讀完、新手引導的關卡放行之後，
// 動態才掛上、才開始讀，打開 App 的骨架多等好幾趟。這裡只是先讀進快取，畫面照樣用自己的 hook；
// 讀失敗就算了，畫面掛上時會自己再讀。動態與好友只在首頁網址預讀（從別的頁面打開時用不到）。
export function BootPrefetch({ userId }: { userId: string }) {
  const queryClient = useQueryClient();
  useEffect(() => {
    void queryClient.prefetchQuery({ queryKey: queryKeys.settings, queryFn: getMySettings, staleTime: SETTINGS_STALE_MS });
    if (window.location.pathname === '/') {
      void queryClient.prefetchInfiniteQuery(feedQueryOptions(userId));
      void queryClient.prefetchQuery({ queryKey: FRIENDS_KEY, queryFn: listFriends, staleTime: BOOT_STALE_MS });
    }
  }, [queryClient, userId]);
  return null;
}
