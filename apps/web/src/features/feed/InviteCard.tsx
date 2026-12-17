import { queryOptions, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { useSession } from '../../data/auth.ts';
import { useAvatar, useMyIdentity } from '../../data/hooks.ts';
import { closeInviteCard, loadInviteCard, type InviteCardState } from '../../data/invite.ts';
import { track } from '../../data/track.ts';
import { t } from '../../i18n/index.ts';
import { Button } from '../../ui/Button.tsx';
import { Avatar } from '../me/Avatar.tsx';
import { BOOT_STALE_MS } from './useFeed.ts';

const COLLAPSE_MS = 200;

// 'published-cooks' 開頭：發佈紀錄後既有的 invalidate 會一起重讀
const inviteCardKey = (userId: string | undefined) => ['published-cooks', 'invite-card', userId] as const;

// 邀請朋友卡片要不要出現（02 G〈邀請朋友卡片的時機〉）：每次回到動態都問一次資料庫。讀不到就當作沒有。
// 動態不等這個查詢；有沒有放進這一次的動態由 feedCards.ts 決定。開 App 時就先讀（prefetchInviteCard），
// 那一次就是第一次掛上動態要問的，掛上時不再問一次
let bootRead = false;

export function inviteCardQueryOptions(userId: string | undefined) {
  return queryOptions({
    queryKey: inviteCardKey(userId),
    refetchOnMount: (query) => (bootRead && Date.now() - query.state.dataUpdatedAt < BOOT_STALE_MS ? false : 'always'),
    queryFn: async () => {
      const card = await loadInviteCard();
      if (card.started) track('invite_card.shown', { first: card.started === 'first' });
      return card;
    },
  });
}

export function prefetchInviteCard(queryClient: QueryClient, userId: string) {
  bootRead = true;
  return queryClient.prefetchQuery(inviteCardQueryOptions(userId));
}

export function useInviteCard() {
  const userId = useSession()?.user.id;
  const query = useQuery({ ...inviteCardQueryOptions(userId), enabled: !!userId });
  // 放在 useQuery 後面：掛上（訂閱）時判斷完才清掉
  useEffect(() => {
    if (userId) bootRead = false;
  }, [userId]);
  return query;
}

// 動態最上面只有自己看得到的小卡（17 畫面 1）。邀請名額的數字是產品原則 6 允許的例外
export function InviteCard({ remaining }: { remaining: number }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const userId = useSession()?.user.id;
  const identity = useMyIdentity();
  const avatar = useAvatar(userId);
  const [closing, setClosing] = useState(false);

  const close = async (action: 'invite' | 'dismiss') => {
    track('invite_card.closed', { action });
    const key = inviteCardKey(userId);
    await queryClient.cancelQueries({ queryKey: key });
    queryClient.setQueryData<InviteCardState>(key, (c) => c && { ...c, show: false, started: null });
    // 沒收成功的話，下次打開動態還在，不另外提示
    closeInviteCard().catch(() => {});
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
        <aside aria-label={t('feed.inviteCard.title')} className="rounded-2xl bg-surface p-4">
          <div className="flex items-center gap-3">
            <Avatar photo={avatar.data} name={identity.data?.display_name ?? ''} size={40} />
            <div className="min-w-0">
              <p className="m-0 text-body font-bold text-ink">{t('feed.inviteCard.title')}</p>
              <p className="m-0 text-caption text-ink-muted">{t('feed.inviteCard.remaining', { count: remaining })}</p>
            </div>
          </div>
          <div className="mt-3 flex justify-end gap-2">
            <Button variant="muted" onClick={dismiss} disabled={closing}>{t('feed.inviteCard.dismiss')}</Button>
            <Button
              className='relative h-8! px-3.5! text-caption! before:absolute before:inset-x-0 before:-inset-y-1.5 before:content-[""]'
              disabled={closing}
              onClick={() => {
                void close('invite').then(() => navigate('/add-friend'));
              }}
            >
              {t('feed.inviteCard.invite')}
            </Button>
          </div>
        </aside>
      </div>
    </div>
  );
}
