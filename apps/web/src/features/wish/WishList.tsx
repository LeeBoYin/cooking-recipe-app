import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { track } from '../../data/track.ts';
import { deleteWish, listWishes, restoreWish, type WishWithAncestor } from '../../data/wishes.ts';
import { t } from '../../i18n/index.ts';
import { Button } from '../../ui/Button.tsx';
import { RowsSkeleton } from '../../ui/Skeleton.tsx';
import { CookBody } from '../body/CookBody.tsx';
import { AncestorCard } from '../links/AncestorCard.tsx';
import { EmptyState } from '../shell/EmptyState.tsx';
import { Icon } from '../shell/Icon.tsx';
import { WishIllustration } from '../shell/illustrations/index.tsx';
import { useToast } from '../shell/Toast.tsx';
import { WishSheet } from './WishSheet.tsx';
import { WishShareSheet } from './WishShareSheet.tsx';

// 「我的」的「想做」分頁：新的在前面；不顯示放了多久、不提醒（02 C）。
// 每一筆有看得到的「我做了」與「刪除」按鈕；刪除後出現提示可以復原。
export function WishList() {
  const wishes = useQuery({ queryKey: ['wishes'], queryFn: () => listWishes() });
  const [adding, setAdding] = useState(false);
  if (wishes.isError) return <p role="alert" className="m-0 text-caption text-error">{t('wish.loadError')}</p>;
  if (!wishes.data) return <RowsSkeleton />;
  if (wishes.data.length === 0) {
    // 「新增想做」和「＋」面板裡的是同一個面板
    return (
      <>
        <EmptyState
          illustration={<WishIllustration />}
          body={t('wish.empty')}
          action={<Button variant="secondary" onClick={() => setAdding(true)}>{t('add.wish')}</Button>}
        />
        {adding && <WishSheet adding onClose={() => setAdding(false)} />}
      </>
    );
  }
  return (
    <ul className="m-0 flex list-none flex-col gap-3 p-0">
      {wishes.data.map((w) => (
        <li key={w.id}>
          <WishCard wish={w} />
        </li>
      ))}
    </ul>
  );
}

function WishCard({ wish }: { wish: WishWithAncestor }) {
  const navigate = useNavigate();
  const toast = useToast();
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['wishes'] });
  const [sharing, setSharing] = useState(false);

  // 先進 5a-0，菜名與來源帶進發紀錄，發佈時把這筆想做標成做出來了；
  // 從朋友的紀錄收進來的，發紀錄時接著那一筆做（看不到了會自動拿掉）
  const cook = () => {
    void navigate('/record', {
      state: {
        from: {
          title: wish.title,
          ancestor: wish.ancestors,
          wishId: wish.id,
          continueCookId: wish.source_cook_id ?? undefined,
        },
      },
    });
  };

  const remove = async () => {
    try {
      await deleteWish(wish.id);
      track('wish.deleted');
      void refresh();
      toast(t('wish.deleted'), {
        action: {
          label: t('wish.undo'),
          onClick: () => {
            void restoreWish(wish.id).then(refresh).catch(() => toast(t('wish.error.generic')));
          },
        },
      });
    } catch {
      toast(t('wish.error.generic'));
    }
  };

  return (
    <div className="flex flex-col gap-2 rounded-card bg-surface p-3">
      <b className="break-words text-list">{wish.title}</b>
      {wish.note && <CookBody body={wish.note} className="text-caption text-ink-muted" />}
      {wish.ancestors && <AncestorCard ancestor={wish.ancestors} />}
      <button
        type="button"
        onClick={() => setSharing(true)}
        className="flex min-h-11 items-center gap-2 self-start border-0 bg-transparent p-0 text-left font-[inherit] text-caption text-ink-muted"
      >
        <Icon name="share" size={18} />
        {wish.shared_to_feed ? t('wish.shared') : t('wish.shareAction')}
      </button>
      {sharing && <WishShareSheet wish={wish} onClose={() => setSharing(false)} />}
      <div className="flex items-center justify-between gap-2">
        <Button variant="secondary" className="h-11 flex-1" onClick={cook}>{t('wish.cook')}</Button>
        <button
          type="button"
          aria-label={t('wish.delete')}
          onClick={() => void remove()}
          className="flex size-11 shrink-0 items-center justify-center border-0 bg-transparent text-ink-muted"
        >
          <Icon name="trash" size={20} />
        </button>
      </div>
    </div>
  );
}
