import { useEffect, useRef, useState, type RefObject } from 'react';
import { infiniteQueryOptions, useInfiniteQuery, useQuery, useQueryClient, type InfiniteData, type QueryClient } from '@tanstack/react-query';
import { useSession } from '../../data/auth.ts';
import { loadFeedPage, loadFeedStatus, markFeedSeen, type FeedCursor, type FeedItem, type FeedPage, type FeedStatus } from '../../data/feed.ts';
import { primeAvatars } from '../../data/hooks.ts';
import { signPhotoUrls } from '../../data/photos.ts';
import { track } from '../../data/track.ts';
import { importQuietly } from '../../pwa/bootDiagnostics.ts';
import { monthArts } from '../shell/illustrations/MonthIllustration.tsx';
import { primeSocial } from '../social/socialQueries.ts';
import { resetFeedNewSince } from './feedNewSince.ts';
import { seenPoint, unseenNewest } from './feedSeen.ts';
import { groupBody } from './groupBody.ts';
import { joinPages, mergeLastFeed, needsNextPage } from './lastFeed.ts';
import { RECAP_KEY } from './RecapCard.tsx';

// 'published-cooks' 開頭：發佈、刪除紀錄時既有的 invalidate 會一起讓動態重讀
export const feedKey = (userId: string | undefined) => ['published-cooks', 'feed', userId] as const;
const feedStatusKey = (userId: string | undefined) => ['published-cooks', 'feed-latest', userId] as const;
const STATUS_POLL_MS = 60_000;
// 卡片要連續兩次檢查都在畫面上才算看到：滑過去、轉場中一閃而過的不算
const SEEN_CHECK_MS = 300;
const RETRY_CHECKS = 20;
// 開 App 先讀進快取的動態，這段時間內掛上畫面不再重讀一次（下拉重新整理與「有新的分享」照舊）
export const BOOT_STALE_MS = 30_000;

// 自己剛發佈（或收回）了會出現在動態的東西：動態整份重讀，回到動態就是最新的，不用手動重新整理。
// 用 reset 而不是 invalidate：動態沒在畫面上時，invalidate 只標成過期，回去會先看到舊的那份
export function refreshFeedAfterOwnPost(queryClient: QueryClient): void {
  resetFeedNewSince();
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
  queryClient.setQueriesData<FeedStatus>({ queryKey: latestKey }, (data) =>
    data && (data.latest?.postId === postId ? { ...data, latest: null } : data),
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
// 再同時做這幾件事（有時節卡時也載入插圖），等這一批到了才算讀完：用一次 post_social 把這一頁的反應與留言預覽放進各張卡片的快取，
// 和一次把這一頁的照片與大頭貼簽好網址（和簽名網址的快取共用）。
// 卡片一次到位，頭像和照片不用每張各發一次請求，也不會先出現卡片、其他東西晚到才把下面的卡片頂下去。
// 批次讀失敗時照樣回傳這一頁，卡片自己讀。第一頁、下一頁、重新整理都走這裡
export async function loadFeedPageWithSocial(queryClient: QueryClient, cursor: FeedCursor | null): Promise<FeedPage> {
  const page = await loadFeedPage(cursor);
  primeAvatars(queryClient, page.avatars);
  await Promise.all([
    primeSocial(queryClient, page.items.filter((i) => i.kind !== 'seasonal').map((i) => i.postId)),
    signPhotoUrls(feedPagePhotoPaths(page)).catch(() => undefined),
    importQuietly(groupBody.load),
    page.items.some((i) => i.kind === 'seasonal') && importQuietly(monthArts.load),
  ]);
  return page;
}

// 讀第一頁。已經有載入過的動態（上次的畫面、或切到別的分頁再回來）時放進那一份裡（lastFeed.ts）：
// 新的不插進去，用「有新的分享」提示，正在看的位置不會跳。下拉重新整理才整份換掉
async function loadFirstPage(queryClient: QueryClient, userId: string | undefined): Promise<FeedPage> {
  const shown = () => {
    const page = queryClient.getQueryData<InfiniteData<FeedPage>>(feedKey(userId))?.pages[0];
    return page && !page.replace && page.last !== 'replace' ? page : undefined;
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
    // 在別的分頁待多久都留著：回到動態停在原本的位置
    gcTime: Infinity,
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

// 動態的狀態：最新的一則、有沒有沒看到的朋友動態、看到哪裡。底部列的紅點與「有新的分享」共用這一份，
// 底部列在的時候每分鐘與回到 App 時查一次（內頁沒有底部列，不查）。
// poll 只有底部列給：每個用到的地方各自計時的話，一分鐘會查好幾次
export function useFeedStatus(poll = false) {
  const userId = useSession()?.user.id;
  return useQuery({
    queryKey: feedStatusKey(userId),
    enabled: !!userId,
    staleTime: 0,
    queryFn: loadFeedStatus,
    refetchInterval: poll ? STATUS_POLL_MS : false,
  });
}

// 卡片現在看得到：App 在前景、不在轉場中、露出得夠多、而且沒有被面板之類的蓋住
function onScreen(card: Element | null | undefined): boolean {
  if (!card || document.visibilityState !== 'visible' || document.documentElement.dataset.vt) return false;
  const nav = document.querySelector('nav[aria-label="main"]')?.getBoundingClientRect().top ?? window.innerHeight;
  const box = card.getBoundingClientRect();
  const y = seenPoint(box, { top: 0, bottom: Math.min(window.innerHeight, nav) });
  return y !== null && card.contains(document.elementFromPoint(box.left + box.width / 2, y));
}

// 記看到哪裡：第一次畫出動態時記起點；之後最新那一則朋友動態的卡片真的出現在畫面上才往前記
export function useMarkFeedSeen(list: RefObject<HTMLElement | null>, items: FeedItem[], ready: boolean) {
  const userId = useSession()?.user.id;
  const queryClient = useQueryClient();
  const seen = useFeedStatus().data?.seen;
  const needsStart = ready && seen === null;
  const target = ready && seen ? unseenNewest(items, userId, seen)?.postId : undefined;
  // 記過的不再記一次（那一則剛好被刪掉時，位置不會前進）
  const marked = useRef(new Set<string>());

  useEffect(() => {
    if (!needsStart) return;
    void markFeedSeen()
      .then(() => queryClient.invalidateQueries({ queryKey: feedStatusKey(userId) }))
      .catch(() => undefined);
  }, [needsStart, userId, queryClient]);

  useEffect(() => {
    if (!target) return;
    let hits = 0;
    let sending = false;
    const timer = setInterval(() => {
      if (sending || marked.current.has(target)) return;
      hits = onScreen(list.current?.querySelector(`[data-posts~="${target}"]`)) ? hits + 1 : Math.min(hits + 1, 0);
      if (hits < 2) return;
      sending = true;
      void markFeedSeen(target)
        .then(() => {
          marked.current.add(target);
          return queryClient.invalidateQueries({ queryKey: feedStatusKey(userId) });
        })
        // 沒記成功（多半是沒網路）：隔一陣子還看得到再記
        .then(
          () => (hits = 0),
          () => (hits = -RETRY_CHECKS),
        )
        .finally(() => (sending = false));
    }, SEEN_CHECK_MS);
    return () => clearInterval(timer);
  }, [target, userId, queryClient, list]);
}

// 「有新的分享」：最新的一則比目前載入的都新才提示，點了才載入（不在捲動時跳動）
// held：重讀動態時就知道有新的，還沒放進來
// 滑掉或按 ✕ 只是先收起：記下當時最新的一則，之後有更新的、或離開再回到動態時會再出現
export function useFeedFresh(items: FeedItem[], loaded: boolean, held: boolean) {
  const userId = useSession()?.user.id;
  const queryClient = useQueryClient();
  const status = useFeedStatus();
  const top = loaded ? status.data?.latest : undefined;
  const newest = items.reduce<string | null>((m, i) => (m === null || i.publishedAt > m ? i.publishedAt : m), null);
  const hasNew = held || (!!top && !items.some((i) => i.postId === top.postId) && (newest === null || top.publishedAt > newest));
  const latestId = status.data?.latest?.postId ?? null;
  const [dismissed, setDismissed] = useState<{ id: string | null } | null>(null);
  // 收起時還沒讀到最新的一則：讀到了再補記，不要馬上又跳出來
  if (dismissed && dismissed.id === null && latestId !== null) setDismissed({ id: latestId });
  const isDismissed = dismissed !== null && (dismissed.id === null || dismissed.id === latestId);
  return {
    hasNew: hasNew && !isDismissed,
    dismiss: () => setDismissed({ id: latestId }),
    // keepRecap：近況卡片已經讀好、還沒放進畫面，這次就放那一份
    load: (keepRecap: boolean) => {
      track('feed.new_loaded');
      resetFeedNewSince();
      void queryClient.resetQueries({ queryKey: feedKey(userId) });
      if (!keepRecap) void queryClient.invalidateQueries({ queryKey: RECAP_KEY });
      void queryClient.invalidateQueries({ queryKey: feedStatusKey(userId) });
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
