import { listFriends } from '../../data/friends.ts';

// 好友相關的查詢 key：改了好友、邀請、封鎖就一起重讀
export const FRIENDS_KEY = ['friends'] as const;
// 好友名單幾乎不變，5 分鐘內各畫面共用同一份；新好友、封鎖等變動都會 invalidate，收到通知時也重讀
export const FRIENDS_STALE_MS = 5 * 60_000;
export const friendsQueryOptions = { queryKey: FRIENDS_KEY, queryFn: listFriends, staleTime: FRIENDS_STALE_MS } as const;
export const REQUESTS_KEY = ['friend-requests'] as const;
// 放在 REQUESTS_KEY 底下：重讀收到的邀請時一起重讀
export const SENT_REQUESTS_KEY = ['friend-requests', 'sent'] as const;
export const BLOCKS_KEY = ['blocks'] as const;
export const SUGGESTIONS_KEY = ['friend-suggestions'] as const;
export const FRIEND_CODE_KEY = ['friend-code'] as const;
