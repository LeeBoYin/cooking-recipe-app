import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { hasNewSuggestions, markSuggestionsSeen } from '../../data/friends.ts';
import { SUGGESTIONS_KEY } from './queries.ts';

// 放在 SUGGESTIONS_KEY 底下：按了「不認識」、名單重讀時一起重讀
const NEW_SUGGESTIONS_KEY = [...SUGGESTIONS_KEY, 'new'] as const;

// 有沒有新的可能認識的人（好友還少的人才會有）。底部列的紅點用。
// 不是急事，不每分鐘查：打開 App、回到 App 時查一次就好
export function useNewSuggestions() {
  return useQuery({ queryKey: NEW_SUGGESTIONS_KEY, queryFn: hasNewSuggestions, staleTime: 5 * 60_000 });
}

// 名單畫在「我和朋友」頁上了就算看過，紅點熄掉。回傳這一次打開時是不是有新的：小標題的鈴鐺要留著，才知道紅點是這裡來的
export function useSeeSuggestions(drawn: boolean): boolean {
  const queryClient = useQueryClient();
  const isNew = useNewSuggestions().data === true;
  const [wasNew, setWasNew] = useState(false);
  if (isNew && !wasNew) setWasNew(true);
  useEffect(() => {
    if (!drawn || !isNew) return;
    // 沒記成功的話，下次打開 App 再亮一次
    markSuggestionsSeen().catch(() => {});
    void queryClient.cancelQueries({ queryKey: NEW_SUGGESTIONS_KEY });
    queryClient.setQueryData(NEW_SUGGESTIONS_KEY, false);
  }, [drawn, isNew, queryClient]);
  return wasNew;
}
