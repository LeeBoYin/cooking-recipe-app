import { useEffect, useState } from 'react';
import { useSession } from '../../data/auth.ts';
import { markFeedRecapSeen, type FeedRecap } from '../../data/feed.ts';
import type { Friend } from '../../data/friends.ts';
import { track } from '../../data/track.ts';
import { decideCards, inviteCardShown, recapCardShown, shouldMarkRecapSeen, type CardsDecision } from './feedCards.ts';
import { useInviteCard } from './InviteCard.tsx';
import { useFeedRecap, visibleRecap } from './RecapCard.tsx';

// 這一份近況資料（依使用者）已經告訴資料庫「看到這裡」了：回到動態（卡片還在）不再重記
const markedAt = new Map<string, number>();

// 動態最上面的近況卡片與邀請朋友卡片（02 G）。動態不等它們：動態畫出來那一刻有回來的才放，
// 之後才回來的不放（不把下面的內容往下推），資料留在快取給下次打開用。
// 「看到這裡」只在動態畫出來、近況的結果已經在手上之後才記；沒趕上的不記，下次打開還在。
export function useFeedCards(feedReady: boolean, friends: Friend[]) {
  const userId = useSession()?.user.id;
  const inviteCard = useInviteCard();
  const feedRecap = useFeedRecap();

  // 動態畫出來的那一刻決定一次（在算 render 的時候設定，第一次畫出動態的那一版就用得上）
  const [stored, setStored] = useState<CardsDecision | null>(null);
  const decision = decideCards(
    { feedReady, recapIn: feedRecap.ready, recapAt: feedRecap.updatedAt, inviteIn: inviteCard.isSuccess },
    stored,
  );
  if (decision !== stored) setStored(decision);

  const recap: FeedRecap | null = recapCardShown(decision, feedRecap)
    ? visibleRecap(feedRecap.recap, friends)
    : null;
  const invite = inviteCardShown(decision, inviteCard.data?.show) ? (inviteCard.data ?? null) : null;

  const hasRecap = !!recap;
  useEffect(() => {
    if (!userId || !decision || !shouldMarkRecapSeen(decision, markedAt.get(userId))) return;
    const at = decision.recapAt;
    markedAt.set(userId, at);
    if (hasRecap) track('feed_recap.shown');
    // 沒記成功就讓下一次畫出動態時再記
    markFeedRecapSeen().catch(() => {
      if (markedAt.get(userId) === at) markedAt.delete(userId);
    });
  }, [userId, decision, hasRecap]);

  return { recap, invite };
}
