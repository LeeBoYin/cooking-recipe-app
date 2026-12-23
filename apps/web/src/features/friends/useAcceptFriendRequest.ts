import { useMutation, useQueryClient } from '@tanstack/react-query';
import { respondFriendRequest, type FriendRequest } from '../../data/friends.ts';
import { t } from '../../i18n/index.ts';
import { useToast } from '../shell/Toast.tsx';
import { FRIENDS_KEY, REQUESTS_KEY } from './queries.ts';

// 確認收到的好友邀請（好友邀請那一列、個人小卡共用）
export function useAcceptFriendRequest() {
  const toast = useToast();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (request: FriendRequest) => respondFriendRequest(request.friendshipId, true),
    onSuccess: (result, request) => {
      toast(t(result === 'accepted' ? 'friends.requests.accepted' : 'friends.requests.gone', { name: request.displayName }));
      void queryClient.invalidateQueries({ queryKey: FRIENDS_KEY });
      void queryClient.invalidateQueries({ queryKey: REQUESTS_KEY });
    },
    onError: () => toast(t('friends.actionFailed')),
  });
}
