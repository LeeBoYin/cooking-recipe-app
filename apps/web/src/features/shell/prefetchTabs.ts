import type { QueryClient } from '@tanstack/react-query';
import { listDrafts, listMyDishes, listPublishedCooks, type PublishedCooksPage } from '../../data/cooks.ts';
import { getMyFriendCode, listFriendSuggestions, listSentFriendRequests } from '../../data/friends.ts';
import { getMyIdentity } from '../../data/account.ts';
import { queryKeys } from '../../data/hooks.ts';
import { friendCardsQueryOptions, FRIEND_CODE_KEY, SENT_REQUESTS_KEY, SUGGESTIONS_KEY } from '../friends/queries.ts';
import { wishCollectionsQueryOptions, wishesQueryOptions } from '../wish/queries.ts';

// 打開 App、動態讀完之後，把其他主頁（我的菜、想做、我和朋友）第一個畫面要的資料先讀進快取，切過去就有內容（04 ADR-09）。
// 只讀清單的文字資料，不簽照片的網址、不載照片：照片切過去才載入，還沒到的格子先是底色。
// 每次打開 App 只讀一次；已經讀過的不重讀（手機上暫存的除外，它們標成要重讀）。讀失敗就算了，切過去時會自己再讀。
// gcTime：在這次打開期間都留著，過了 30 秒才切過去也先看到內容、同時重讀
const KEEP = { staleTime: Infinity, gcTime: Infinity } as const;

export function prefetchTabs(queryClient: QueryClient, userId: string): void {
  // 我的菜
  void queryClient.prefetchQuery({ queryKey: ['drafts'], queryFn: listDrafts, ...KEEP });
  void queryClient.prefetchQuery({ queryKey: ['my-dishes'], queryFn: listMyDishes, ...KEEP });
  void queryClient.prefetchInfiniteQuery({
    queryKey: ['published-cooks', userId],
    queryFn: ({ pageParam }) => listPublishedCooks(userId, pageParam),
    initialPageParam: null as PublishedCooksPage['next'],
    ...KEEP,
  });
  // 想做
  void queryClient.prefetchQuery({ ...wishesQueryOptions, ...KEEP });
  void queryClient.prefetchQuery({ ...wishCollectionsQueryOptions, ...KEEP });
  // 我和朋友
  void queryClient.prefetchQuery({ queryKey: queryKeys.identity, queryFn: getMyIdentity, ...KEEP });
  void queryClient.prefetchQuery({ ...friendCardsQueryOptions, ...KEEP });
  void queryClient.prefetchQuery({ queryKey: FRIEND_CODE_KEY, queryFn: getMyFriendCode, ...KEEP });
  void queryClient.prefetchQuery({ queryKey: SENT_REQUESTS_KEY, queryFn: listSentFriendRequests, ...KEEP });
  void queryClient.prefetchQuery({ queryKey: SUGGESTIONS_KEY, queryFn: listFriendSuggestions, ...KEEP });
}

/** 等畫面空下來（動態的卡片與照片先畫）才開始；回傳取消 */
export function prefetchTabsWhenIdle(queryClient: QueryClient, userId: string): () => void {
  const run = () => prefetchTabs(queryClient, userId);
  if (typeof window.requestIdleCallback === 'function') {
    const id = window.requestIdleCallback(run, { timeout: 2000 });
    return () => window.cancelIdleCallback(id);
  }
  const id = window.setTimeout(run, 500);
  return () => window.clearTimeout(id);
}
