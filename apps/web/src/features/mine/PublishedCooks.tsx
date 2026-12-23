import { useInfiniteQuery } from '@tanstack/react-query';
import { useSession } from '../../data/auth.ts';
import { listPublishedCooks, type PublishedCooksPage } from '../../data/cooks.ts';

// 已發佈的紀錄，一頁一頁往下載入（新的在前）。不傳 ownerId 是自己的（動態與「每一次」照片牆共用）；
// 朋友頁面的「每一次」傳朋友的 ID，只會讀到自己看得到的（RLS）
export function usePublishedCooks(ownerId?: string, enabled = true) {
  const me = useSession()?.user.id;
  const userId = ownerId ?? me;
  return useInfiniteQuery({
    queryKey: ['published-cooks', userId],
    enabled: !!userId && enabled,
    initialPageParam: null as PublishedCooksPage['next'],
    queryFn: ({ pageParam }) => listPublishedCooks(userId as string, pageParam),
    getNextPageParam: (last) => last.next,
  });
}
