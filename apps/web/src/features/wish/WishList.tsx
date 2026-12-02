import { useQuery, useQueryClient } from '@tanstack/react-query';
import { newId } from '@zhusha/core';
import { useNavigate } from 'react-router';
import { track } from '../../data/track.ts';
import { deleteWish, listWishes, restoreWish, type WishWithAncestor } from '../../data/wishes.ts';
import { t } from '../../i18n/index.ts';
import { Button } from '../../ui/Button.tsx';
import { AncestorCard } from '../links/AncestorCard.tsx';
import { openPhotoPicker, setPickedFiles } from '../record/pickPhotos.ts';
import { EmptyState } from '../shell/EmptyState.tsx';
import { Icon } from '../shell/Icon.tsx';
import { useToast } from '../shell/Toast.tsx';

// 「我的」的「想做」分頁：新的在前面；不顯示放了多久、不提醒（02 C）。
// 每一筆有看得到的「我做了」與「刪除」按鈕；刪除後出現提示可以復原。
export function WishList() {
  const wishes = useQuery({ queryKey: ['wishes'], queryFn: () => listWishes() });
  if (wishes.isError) return <p role="alert" className="m-0 text-caption text-error">{t('wish.loadError')}</p>;
  if (!wishes.data) return <p className="m-0 text-caption text-ink-muted">{t('common.loading')}</p>;
  if (wishes.data.length === 0) return <EmptyState body={t('wish.empty')} />;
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

  // 要在點擊的事件裡同步開照片選擇器，iPhone 才肯開。菜名與來源帶進發紀錄，發佈時把這筆想做標成做出來了
  const cook = () => {
    const state = { from: { title: wish.title, ancestor: wish.ancestors, wishId: wish.id } };
    openPhotoPicker(
      (files) => {
        setPickedFiles(files);
        void navigate(`/record/${newId()}`, { state });
      },
      () => void navigate('/record', { state }),
    );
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
      {wish.note && <p className="m-0 whitespace-pre-wrap break-words text-caption text-ink-muted">{wish.note}</p>}
      {wish.ancestors && <AncestorCard ancestor={wish.ancestors} />}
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
