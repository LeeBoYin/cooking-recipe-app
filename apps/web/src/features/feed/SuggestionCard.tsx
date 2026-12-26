import { queryOptions, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { useSession } from '../../data/auth.ts';
import { closeSuggestionCard, loadSuggestionCard, showSuggestionCard, type FriendSuggestion } from '../../data/friends.ts';
import { track } from '../../data/track.ts';
import { t } from '../../i18n/index.ts';
import { Button } from '../../ui/Button.tsx';
import { IconButton } from '../../ui/IconButton.tsx';
import { SUGGESTION_CARD_KEY } from '../friends/queries.ts';
import { SuggestionRow } from '../friends/SuggestionRow.tsx';
import { BOOT_STALE_MS } from './useFeed.ts';

const COLLAPSE_MS = 200;

const suggestionCardKey = (userId: string | undefined) => [...SUGGESTION_CARD_KEY, userId] as const;

// 和邀請朋友卡片一樣：開 App 時先讀（prefetchSuggestionCard），每次回到動態再問一次。
// 要不要出現由資料庫決定，不該出現時是空的
let bootRead = false;

function suggestionCardQueryOptions(userId: string | undefined) {
  return queryOptions({
    queryKey: suggestionCardKey(userId),
    refetchOnMount: (query) => (bootRead && Date.now() - query.state.dataUpdatedAt < BOOT_STALE_MS ? false : 'always'),
    // 切去問朋友「這是你嗎」再回來，剛送出的那一列還在
    refetchOnWindowFocus: false,
    queryFn: loadSuggestionCard,
  });
}

export function prefetchSuggestionCard(queryClient: QueryClient, userId: string) {
  bootRead = true;
  return queryClient.prefetchQuery(suggestionCardQueryOptions(userId));
}

export function useSuggestionCard() {
  const userId = useSession()?.user.id;
  const query = useQuery({ ...suggestionCardQueryOptions(userId), enabled: !!userId });
  useEffect(() => {
    if (userId) bootRead = false;
  }, [userId]);
  return query;
}

// 動態最上面只有自己看得到的小卡（02 G〈這些人你也認識嗎？〉）：好友還少的人，直接在這裡加朋友的朋友
export function SuggestionCard({ people }: { people: FriendSuggestion[] }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const userId = useSession()?.user.id;
  const [closing, setClosing] = useState(false);

  // 畫出來才算出現一次
  useEffect(() => {
    showSuggestionCard().then(
      (started) => {
        if (started) track('suggestion_card.shown');
      },
      () => {},
    );
  }, []);

  const close = async (action: 'all' | 'dismiss') => {
    track('suggestion_card.closed', { action });
    const key = suggestionCardKey(userId);
    // 沒收成功的話，下次打開動態還在，不另外提示
    closeSuggestionCard().catch(() => {});
    await queryClient.cancelQueries({ queryKey: key });
    queryClient.setQueryData<FriendSuggestion[]>(key, []);
  };

  const dismiss = () => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return void close('dismiss');
    setClosing(true);
    setTimeout(() => void close('dismiss'), COLLAPSE_MS);
  };

  return (
    <div
      className={`grid transition-[grid-template-rows,opacity,margin] duration-200 ${closing ? '-mb-6 grid-rows-[0fr] opacity-0' : 'grid-rows-[1fr]'}`}
    >
      <div className="min-h-0 overflow-hidden">
        <aside aria-label={t('feed.suggestionCard.title')} className="rounded-2xl bg-surface p-4">
          <div className="flex items-center gap-2">
            <p className="m-0 min-w-0 flex-1 text-body font-bold text-ink">{t('feed.suggestionCard.title')}</p>
            <IconButton icon="close" size={18} className="-my-2.5 -mr-2" label={t('feed.suggestionCard.dismiss')} disabled={closing} onClick={dismiss} />
          </div>
          <ul className="m-0 mt-2 flex list-none flex-col p-0">
            {people.map((p) => (
              <li key={p.userId}>
                <SuggestionRow person={p} via="feed_card" dismissible />
              </li>
            ))}
          </ul>
          <div className="mt-2 flex justify-end">
            <Button
              variant="outline"
              disabled={closing}
              onClick={() => {
                void close('all').then(() => navigate('/me#friends'));
              }}
            >
              {t('feed.suggestionCard.all')}
            </Button>
          </div>
        </aside>
      </div>
    </div>
  );
}
