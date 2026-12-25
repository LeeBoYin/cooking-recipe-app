import { useQuery } from '@tanstack/react-query';
import { getJoinRequests } from '../../data/invite.ts';

export const JOIN_REQUESTS_KEY = ['join-requests'] as const;
const POLL_MS = 60_000;

// 想加入、還沒處理的人。底部列的紅點、「我和朋友」頁的入口和「加好友」頁的清單共用同一份快取，處理完一起更新。
// poll 只有底部列給（和 useFriendRequests 一樣）；fresh：每次打開都重讀，給「加好友」頁的清單
export function useJoinRequests({ poll = false, fresh = false } = {}) {
  return useQuery({
    queryKey: JOIN_REQUESTS_KEY,
    queryFn: getJoinRequests,
    refetchInterval: poll ? POLL_MS : false,
    ...(fresh && { staleTime: 0 }),
  });
}
