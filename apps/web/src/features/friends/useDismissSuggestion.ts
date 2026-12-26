import { useMutation, useQueryClient } from '@tanstack/react-query';
import { dismissFriendSuggestion } from '../../data/friends.ts';
import { track } from '../../data/track.ts';
import { t } from '../../i18n/index.ts';
import { useToast } from '../shell/Toast.tsx';
import { SUGGESTION_CARD_KEY, SUGGESTIONS_KEY } from './queries.ts';

// 可能認識的人按「不認識」：之後不再列出這個人
export function useDismissSuggestion() {
  const toast = useToast();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: dismissFriendSuggestion,
    onSuccess: () => {
      track('friend.suggestion_dismissed');
      toast(t('friends.suggestions.dismissed'));
      void queryClient.invalidateQueries({ queryKey: SUGGESTIONS_KEY });
      void queryClient.invalidateQueries({ queryKey: SUGGESTION_CARD_KEY });
    },
    onError: () => toast(t('friends.actionFailed')),
  });
}
