import type { QueryClient } from '@tanstack/react-query';
import { primeAvatars } from '../../data/hooks.ts';
import { listFriendCards, listFriends } from '../../data/friends.ts';

// 好友相關的查詢 key：改了好友、邀請、封鎖就一起重讀
export const FRIENDS_KEY = ['friends'] as const;
// 好友名單幾乎不變，5 分鐘內各畫面共用同一份；新好友、封鎖等變動都會 invalidate，收到通知時也重讀
export const FRIENDS_STALE_MS = 5 * 60_000;
// 好友的大頭貼路徑跟著清單一起來，放進各人的快取
export async function listFriendsWithAvatars(queryClient: QueryClient) {
  const friends = await listFriends();
  primeAvatars(queryClient, Object.fromEntries(friends.map((f) => [f.friendId, f.avatarPath])));
  return friends;
}
export const friendsQueryOptions = {
  queryKey: FRIENDS_KEY,
  queryFn: ({ client }: { client: QueryClient }) => listFriendsWithAvatars(client),
  staleTime: FRIENDS_STALE_MS,
} as const;
// 「我和朋友」頁的朋友卡片。放在 FRIENDS_KEY 底下：好友名單重讀時一起重讀
export const FRIEND_CARDS_KEY = ['friends', 'cards'] as const;
export const friendCardsQueryOptions = {
  queryKey: FRIEND_CARDS_KEY,
  queryFn: async ({ client }: { client: QueryClient }) => {
    const cards = await listFriendCards();
    primeAvatars(client, Object.fromEntries(cards.map((c) => [c.friendId, c.avatarPath])));
    return cards;
  },
} as const;
export const REQUESTS_KEY = ['friend-requests'] as const;
// 放在 REQUESTS_KEY 底下：重讀收到的邀請時一起重讀
export const SENT_REQUESTS_KEY = ['friend-requests', 'sent'] as const;
export const BLOCKS_KEY = ['blocks'] as const;
export const SUGGESTIONS_KEY = ['friend-suggestions'] as const;
// 動態的推薦小卡列的人
export const SUGGESTION_CARD_KEY = ['suggestion-card'] as const;
export const FRIEND_CODE_KEY = ['friend-code'] as const;
