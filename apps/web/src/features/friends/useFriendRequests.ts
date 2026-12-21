import { useQuery } from '@tanstack/react-query';
import { listFriendRequests } from '../../data/friends.ts';
import { REQUESTS_KEY } from './queries.ts';

const POLL_MS = 60_000;

// 收到的、還沒接受或拒絕的好友邀請。「我和朋友」頁和底部列共用同一份快取。
// poll 只有底部列給：每個用到的地方各自計時的話，一分鐘會查好幾次（和動態的紅點一樣）
export function useFriendRequests(poll = false) {
  return useQuery({
    queryKey: REQUESTS_KEY,
    queryFn: listFriendRequests,
    refetchInterval: poll ? POLL_MS : false,
  });
}
