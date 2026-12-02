import { useInfiniteQuery } from '@tanstack/react-query';
import { useSession } from '../../data/auth.ts';
import { listPublishedCooks, type PublishedCooksPage } from '../../data/cooks.ts';

// 自己已發佈的紀錄，一頁一頁往下載入（新的在前）。動態與「每一次」照片牆共用。
export function usePublishedCooks() {
  const userId = useSession()?.user.id;
  return useInfiniteQuery({
    queryKey: ['published-cooks', userId],
    enabled: !!userId,
    initialPageParam: null as PublishedCooksPage['next'],
    queryFn: ({ pageParam }) => listPublishedCooks(userId as string, pageParam),
    getNextPageParam: (last) => last.next,
  });
}
