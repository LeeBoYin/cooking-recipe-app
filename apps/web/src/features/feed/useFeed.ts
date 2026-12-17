import { useEffect, useRef } from 'react';
import { infiniteQueryOptions, useInfiniteQuery, useQuery, useQueryClient, type InfiniteData, type QueryClient } from '@tanstack/react-query';
import { useSession } from '../../data/auth.ts';
import { loadFeedPage, type FeedCursor, type FeedItem, type FeedPage } from '../../data/feed.ts';
import { primeAvatars } from '../../data/hooks.ts';
import { signPhotoUrls } from '../../data/photos.ts';
import { track } from '../../data/track.ts';
import { primeSocial } from '../social/socialQueries.ts';
import { joinPages, mergeLastFeed, needsNextPage } from './lastFeed.ts';
import { RECAP_KEY } from './RecapCard.tsx';

// 'published-cooks' 開頭：發佈、刪除紀錄時既有的 invalidate 會一起讓動態重讀
export const feedKey = (userId: string | undefined) => ['published-cooks', 'feed', userId] as const;
const LATEST_POLL_MS = 60_000;
// 開 App 先讀進快取的動態，這段時間內掛上畫面不再重讀一次（下拉重新整理與「有新的分享」照舊）
export const BOOT_STALE_MS = 30_000;

// 自己剛發佈（或收回）了會出現在動態的東西：動態整份重讀，回到動態就是最新的，不用手動重新整理。
// 用 reset 而不是 invalidate：動態沒在畫面上時，invalidate 只標成過期，回去會先看到舊的那份
export function refreshFeedAfterOwnPost(queryClient: QueryClient): void {
  void queryClient.resetQueries({ queryKey: ['published-cooks', 'feed'] });
  void queryClient.invalidateQueries({ queryKey: ['published-cooks'] });
}

// 從已載入的動態拿掉一則（按了不認識之後）：只改快取，不整份重讀，捲動的位置不會跳
export function removeFromFeed(queryClient: QueryClient, postId: string): void {
  queryClient.setQueriesData<InfiniteData<FeedPage>>({ queryKey: ['published-cooks', 'feed'] }, (data) =>
    data && {
      ...data,
      pages: data.pages.map((page) => ({ ...page, items: page.items.filter((i) => i.postId !== postId) })),
    },
  );
  // 「有新的分享」看的最新一則也拿掉並重讀，不然拿掉的那則會被當成新的
  const latestKey = ['published-cooks', 'feed-latest'];
  queryClient.setQueriesData<FeedPage>({ queryKey: latestKey }, (data) =>
    data && { ...data, items: data.items.filter((i) => i.postId !== postId) },
  );
  void queryClient.invalidateQueries({ queryKey: latestKey });
}

// 這一頁要簽網址的照片：卡片的照片與每個人的大頭貼，一次簽完
export function feedPagePhotoPaths(page: FeedPage): string[] {
  const paths = new Set<string>();
  for (const item of page.items) if (item.kind === 'cook') for (const p of item.photos) paths.add(p.feed_path);
  for (const path of Object.values(page.avatars)) if (path) paths.add(path);
  return [...paths];
}

// 讀一頁動態：卡片上每個人的大頭貼路徑跟著 feed_page 一起來（放進各人的快取）；
// 再同時做兩件事，等這一批到了才算讀完：用一次 post_social 把這一頁的反應與留言預覽放進各張卡片的快取，
// 和一次把這一頁的照片與大頭貼簽好網址（和簽名網址的快取共用）。
// 卡片一次到位，頭像和照片不用每張各發一次請求，也不會先出現卡片、其他東西晚到才把下面的卡片頂下去。
// 批次讀失敗時照樣回傳這一頁，卡片自己讀。第一頁、下一頁、重新整理都走這裡
export async function loadFeedPageWithSocial(queryClient: QueryClient, cursor: FeedCursor | null): Promise<FeedPage> {
  const page = await loadFeedPage(cursor);
  primeAvatars(queryClient, page.avatars);
  await Promise.all([
    primeSocial(queryClient, page.items.map((i) => i.postId)),
    signPhotoUrls(feedPagePhotoPaths(page)).catch(() => undefined),
  ]);
  return page;
}

// 讀第一頁。畫面上是上次的動態時，放進那一份裡（lastFeed.ts），正在看的位置不會跳
async function loadFirstPage(queryClient: QueryClient, userId: string | undefined): Promise<FeedPage> {
  const shown = () => {
    const page = queryClient.getQueryData<InfiniteData<FeedPage>>(feedKey(userId))?.pages[0];
    return page?.last === 'shown' ? page : undefined;
  };
  const page = await loadFeedPageWithSocial(queryClient, null);
  const before = shown();
  let fresh = page;
  if (before && needsNextPage(before, page)) {
    fresh = await loadFeedPageWithSocial(queryClient, page.next).then((more) => joinPages(page, more), () => page);
  }
  const last = shown();
  return last ? mergeLastFeed(last, fresh) : fresh;
}

// 動態的讀取設定：畫面與開 App 時的預先讀取（BootPrefetch）共用，快取才對得上
export function feedQueryOptions(userId: string | undefined, queryClient: QueryClient) {
  return infiniteQueryOptions({
    queryKey: feedKey(userId),
    staleTime: BOOT_STALE_MS,
    initialPageParam: null as FeedPage['next'],
    queryFn: ({ pageParam }) => (pageParam ? loadFeedPageWithSocial(queryClient, pageParam) : loadFirstPage(queryClient, userId)),
    getNextPageParam: (last) => last.next,
  });
}

// 自己和朋友的動態，一頁一頁往下載入
export function useFeed() {
  const userId = useSession()?.user.id;
  const queryClient = useQueryClient();
  return useInfiniteQuery({ ...feedQueryOptions(userId, queryClient), enabled: !!userId });
}

// 「有新的分享」：每分鐘（和回到 App 時）看一眼最新的一則；比目前載入的都新才提示，點了才載入（不在捲動時跳動）
// held：重讀上次的動態時就知道有新的，還沒放進來
export function useFeedFresh(items: FeedItem[], loaded: boolean, held: boolean) {
  const userId = useSession()?.user.id;
  const queryClient = useQueryClient();
  const latest = useQuery({
    queryKey: ['published-cooks', 'feed-latest', userId],
    enabled: !!userId && loaded,
    queryFn: () => loadFeedPage(null, 1),
    refetchInterval: LATEST_POLL_MS,
  });
  const top = latest.data?.items[0];
  const newest = items.reduce<string | null>((m, i) => (m === null || i.publishedAt > m ? i.publishedAt : m), null);
  const hasNew = held || (!!top && !items.some((i) => i.postId === top.postId) && (newest === null || top.publishedAt > newest));
  return {
    hasNew,
    // keepRecap：近況卡片已經讀好、還沒放進畫面，這次就放那一份
    load: (keepRecap: boolean) => {
      track('feed.new_loaded');
      void queryClient.resetQueries({ queryKey: feedKey(userId) });
      if (!keepRecap) void queryClient.invalidateQueries({ queryKey: RECAP_KEY });
      void queryClient.invalidateQueries({ queryKey: ['published-cooks', 'feed-latest', userId] });
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
  };
}

// 看完時記一次（只記有看完這件事）
export function useTrackEndReached(reached: boolean) {
  const sent = useRef(false);
  useEffect(() => {
    if (reached && !sent.current) {
      sent.current = true;
      track('feed.end_reached');
    }
  }, [reached]);
}
