import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useLayoutEffect } from 'react';
import { getMySettings } from '../../data/account.ts';
import { queryKeys, SETTINGS_STALE_MS } from '../../data/hooks.ts';
import { prefetchInviteCard } from '../feed/InviteCard.tsx';
import { prefetchPromptCard } from '../feed/PromptCard.tsx';
import { feedRecapQueryOptions } from '../feed/RecapCard.tsx';
import { prefetchSuggestionCard } from '../feed/SuggestionCard.tsx';
import { feedQueryOptions } from '../feed/useFeed.ts';
import { friendsQueryOptions } from '../friends/queries.ts';
import { preloadInnerPages } from './innerPages.tsx';
import { placeLastScreen } from './lastScreen.ts';
import { prefetchTabsWhenIdle } from './prefetchTabs.ts';

// 登入狀態一還原就同時開始讀設定、動態、好友、近況、推薦、邀請朋友與提醒卡片：原本是設定讀完、新手引導的關卡放行之後，
// 動態才掛上、才開始讀，打開 App 的骨架多等好幾趟。這裡只是先讀進快取，畫面照樣用自己的 hook；
// 讀失敗就算了，畫面掛上時會自己再讀。動態、好友與卡片只在首頁網址預讀（從別的頁面打開時用不到）。
export function BootPrefetch({ userId, isInner }: { userId: string; isInner: (pathname: string) => boolean }) {
  const queryClient = useQueryClient();
  // 先把上次的畫面放進快取（在畫出骨架之前），下面照樣全部重讀
  useLayoutEffect(() => placeLastScreen(userId), [userId]);
  useEffect(() => {
    void queryClient.prefetchQuery({ queryKey: queryKeys.settings, queryFn: getMySettings, staleTime: SETTINGS_STALE_MS });
    let cancel: () => void = () => undefined;
    let left = false;
    if (window.location.pathname === '/') {
      // 其他主頁的清單等動態讀完、畫面空下來才讀，不和動態搶
      void queryClient.prefetchInfiniteQuery(feedQueryOptions(userId, queryClient)).then(() => {
        if (!left) cancel = prefetchTabsWhenIdle(queryClient, userId);
      });
      void queryClient.prefetchQuery(friendsQueryOptions);
      // 卡片和動態同時開始讀：動態不等它們，要趕在動態畫出來之前回來才放得進去
      void queryClient.prefetchQuery(feedRecapQueryOptions(userId));
      void prefetchSuggestionCard(queryClient, userId);
      void prefetchInviteCard(queryClient, userId);
      void prefetchPromptCard(queryClient, userId);
    }
    return () => {
      left = true;
      cancel();
    };
  }, [queryClient, userId]);
  // 內頁的程式：直接從內頁打開時馬上下載，從分頁打開時等畫面空下來
  useEffect(() => preloadInnerPages(isInner(window.location.pathname)), [isInner]);
  return null;
}
