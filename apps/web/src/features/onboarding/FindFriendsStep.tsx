import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { closeSuggestionCard, listFriendSuggestions, markSuggestionsSeen, showSuggestionCard } from '../../data/friends.ts';
import { t } from '../../i18n/index.ts';
import { SuggestionCard } from '../friends/FriendSuggestions.tsx';
import { SUGGESTIONS_KEY } from '../friends/queries.ts';

// ② 這些人你也認識嗎？（12 ②）：邀請者的朋友，一人一張、一個一個加，不認識的不用理。
// 沒有人可以列（或讀取失敗）就自動跳過，不記成已完成。
// 這一步算動態推薦小卡的一次：剛看過，30 天內動態不再問；「我和朋友」的紅點也不為同一批人亮
export function FindFriendsStep({ onDone, onAutoSkip }: { onDone: (action: 'complete' | 'skip') => void; onAutoSkip: () => void }) {
  const suggestions = useQuery({ queryKey: SUGGESTIONS_KEY, queryFn: listFriendSuggestions });
  const [added, setAdded] = useState(false);
  // 進來時有人可以列就留在這一步：全部按了「不認識」也不會突然跳走
  const [shown, setShown] = useState(false);
  const has = (suggestions.data?.length ?? 0) > 0;
  if (has && !shown) setShown(true);

  const skip = !shown && (suggestions.isError || (suggestions.isSuccess && !has));
  useEffect(() => {
    if (skip) onAutoSkip();
  }, [skip, onAutoSkip]);
  // 沒記成功的話，動態會再問一次，不影響引導
  useEffect(() => {
    if (!shown) return;
    showSuggestionCard().then(closeSuggestionCard).catch(() => {});
    markSuggestionsSeen().catch(() => {});
  }, [shown]);

  if (!shown) return null;
  return (
    <div className="flex flex-1 flex-col gap-4">
      <h1 className="m-0 pt-4 text-title leading-[1.4]">{t('onboarding.friends.title')}</h1>
      <p className="m-0 text-list leading-relaxed text-ink-muted">{t('onboarding.friends.body')}</p>
      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {suggestions.data?.map((s) => (
          <li key={s.userId}>
            <SuggestionCard suggestion={s} via="onboarding" onSent={() => setAdded(true)} />
          </li>
        ))}
      </ul>
      {/* 名單比畫面長時，下一步貼在底部，不用捲完才找得到 */}
      <div className="sticky bottom-0 -mx-5 mt-auto bg-bg px-5 pt-3 pb-[max(env(safe-area-inset-bottom),24px)] -mb-[max(env(safe-area-inset-bottom),24px)]">
        <button
          type="button"
          onClick={() => onDone(added ? 'complete' : 'skip')}
          className="h-12 w-full rounded-full border-0 bg-brand font-[inherit] text-body font-bold text-on-brand"
        >
          {t(added ? 'onboarding.friends.next' : 'onboarding.friends.later')}
        </button>
      </div>
    </div>
  );
}
