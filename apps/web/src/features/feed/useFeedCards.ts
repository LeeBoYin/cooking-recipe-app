import { useEffect, useState } from 'react';
import { useSession } from '../../data/auth.ts';
import { markFeedRecapSeen, type FeedRecap } from '../../data/feed.ts';
import type { Friend } from '../../data/friends.ts';
import { track } from '../../data/track.ts';
import { decideCards, inviteCardShown, pickCard, promptCardShown, recapCardShown, recapLate, shouldMarkRecapSeen, suggestionCardShown, type CardsDecision } from './feedCards.ts';
import { useInviteCard } from './InviteCard.tsx';
import { usePromptCard } from './PromptCard.tsx';
import { useSuggestionCard } from './SuggestionCard.tsx';
import { useFeedRecap, visibleRecap } from './RecapCard.tsx';
import { recapInOneGroup, type FeedEntry } from './feedGroups.ts';

// 這一份近況資料（依使用者）已經告訴資料庫「看到這裡」了：回到動態（卡片還在）不再重記
const markedAt = new Map<string, number>();

// 動態最上面的卡片（02 G）：近況、可能認識的人、邀請朋友、安裝或通知提醒，同一次只放一張。動態不等它們：動態畫出來那一刻有回來的才放，
// 之後才回來的不放（不把下面的內容往下推），資料留在快取給下次打開用。
// 「看到這裡」只在動態畫出來、近況的結果已經在手上之後才記；沒趕上的不記，下次打開還在。
// fromLast：畫面上是上次的動態，還沒重讀；upToDate：重讀完、而且沒有還沒放進來的；entries：動態排好的卡片
export function useFeedCards(feedReady: boolean, friends: Friend[], { fromLast, upToDate, entries }: { fromLast: boolean; upToDate: boolean; entries: FeedEntry[] }) {
  const userId = useSession()?.user.id;
  const suggestionCard = useSuggestionCard();
  const inviteCard = useInviteCard();
  const feedRecap = useFeedRecap();
  const promptCard = usePromptCard();

  const visible = visibleRecap(feedRecap.recap, friends);
  const covered = !!visible && recapInOneGroup(entries, visible.cooks.map((c) => c.cookId));

  // 動態畫出來的那一刻決定一次（在算 render 的時候設定，第一次畫出動態的那一版就用得上）
  const [stored, setStored] = useState<CardsDecision | null>(null);
  const decision = decideCards(
    { feedReady, recapIn: feedRecap.ready, recapAt: feedRecap.updatedAt, peopleIn: suggestionCard.isSuccess, inviteIn: inviteCard.isSuccess, promptIn: promptCard.isSuccess, fromLast, recapCovered: covered },
    stored,
  );
  if (decision !== stored) setStored(decision);

  const recap: FeedRecap | null = recapCardShown(decision, feedRecap) ? visible : null;
  const picked = pickCard({
    recap: !!recap,
    people: suggestionCardShown(decision, (suggestionCard.data?.length ?? 0) > 0),
    invite: inviteCardShown(decision, inviteCard.data?.show),
    prompt: promptCardShown(decision, promptCard.data?.show),
  });
  const people = picked === 'people' ? (suggestionCard.data ?? null) : null;
  const invite = picked === 'invite' ? (inviteCard.data ?? null) : null;
  const prompt = picked === 'prompt' ? (promptCard.data?.kind ?? null) : null;

  const late = recapLate(decision, feedRecap.ready);
  const recapWaiting = late && !!visible && !covered;
  // 晚到、但確定沒有卡片（或收合卡片已經全放了）：動態重讀完都看得到了，一樣記下「看到這裡」
  const markAt = !decision ? null : late ? (upToDate && (!feedRecap.recap || covered) ? feedRecap.updatedAt : null) : decision.recapAt;

  const hasRecap = !!recap;
  useEffect(() => {
    if (!userId || markAt === null || markedAt.get(userId) === markAt) return;
    if (!late && !shouldMarkRecapSeen(decision, markedAt.get(userId))) return;
    const at = markAt;
    markedAt.set(userId, at);
    if (hasRecap) track('feed_recap.shown');
    // 沒記成功就讓下一次畫出動態時再記
    markFeedRecapSeen().catch(() => {
      if (markedAt.get(userId) === at) markedAt.delete(userId);
    });
  }, [userId, decision, hasRecap, late, markAt]);

  return { recap, people, invite, prompt, recapWaiting, recapLate: late };
}
