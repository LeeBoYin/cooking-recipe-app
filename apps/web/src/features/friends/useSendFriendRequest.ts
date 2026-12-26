import { useMutation, useQueryClient } from '@tanstack/react-query';
import { sendFriendRequest, type SendFriendRequestResult } from '../../data/friends.ts';
import { track } from '../../data/track.ts';
import { t } from '../../i18n/index.ts';
import { useToast } from '../shell/Toast.tsx';
import { FRIENDS_KEY, REQUESTS_KEY } from './queries.ts';

export type RequestVia = 'suggestion' | 'welcome_card' | 'person' | 'feed_card' | 'onboarding';

// 直接送好友邀請（可能認識的人、歡迎卡片、個人小卡共用）：
// 送出或直接成為好友時記 friend.added；結果用提示說明。
// 「30 天內被刪除過」時後端照常回 requested，畫面一樣顯示已送出
export function useSendFriendRequest(via: RequestVia, name: string, onResult?: (result: SendFriendRequestResult) => void) {
  const toast = useToast();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (userId: string) => sendFriendRequest(userId),
    onSuccess: (result) => {
      if (result === 'requested' || result === 'befriended') track('friend.added', { via });
      toast(
        result === 'befriended'
          ? t('friends.request.befriended', { name })
          : result === 'too_many_pending'
            ? t('friends.request.tooMany')
            : result === 'invalid' || result === 'self'
              ? t('friends.request.invalid')
              : t('friends.request.sent'),
      );
      if (result === 'befriended') void queryClient.invalidateQueries({ queryKey: FRIENDS_KEY });
      // 包含送出的邀請
      void queryClient.invalidateQueries({ queryKey: REQUESTS_KEY });
      onResult?.(result);
    },
    onError: () => toast(t('friends.actionFailed')),
  });
}

// 這個結果算不算「已經送出」（畫面把按鈕換成已送出）
export const requestSent = (r: SendFriendRequestResult) => r === 'requested' || r === 'already_requested' || r === 'befriended' || r === 'already_friends';
