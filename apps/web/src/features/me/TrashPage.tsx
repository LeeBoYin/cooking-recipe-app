import { useQuery, useQueryClient } from '@tanstack/react-query';
import { listDeletedCooks, restoreCook } from '../../data/cooks.ts';
import { useRetentionDays } from '../../data/hooks.ts';
import { track } from '../../data/track.ts';
import { listWishes, restoreWish } from '../../data/wishes.ts';
import { t } from '../../i18n/index.ts';
import { Button } from '../../ui/Button.tsx';
import { ListGroup } from '../../ui/ListGroup.tsx';
import { RowsSkeleton } from '../../ui/Skeleton.tsx';
import { dayLabelFromTimestamp } from '../mine/model.ts';
import { SubPage } from '../shell/SubPage.tsx';
import { useToast } from '../shell/Toast.tsx';

interface Item {
  kind: 'cook' | 'wish';
  id: string;
  name: string;
  deletedAt: string;
}

const DAY_MS = 24 * 60 * 60 * 1000;

// 最近刪除（02 H）：紀錄與想做，保留期限內可以復原。期限來自系統設定，只顯示到期日、不倒數。
export function TrashPage() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const days = useRetentionDays();
  const cooks = useQuery({ queryKey: ['trash', 'cooks'], queryFn: listDeletedCooks });
  const wishes = useQuery({ queryKey: ['trash', 'wishes'], queryFn: () => listWishes({ deleted: true }) });

  const ready = days.data !== undefined && cooks.data && wishes.data;
  const failed = days.isError || cooks.isError || wishes.isError;
  const items: Item[] = ready
    ? [
        ...cooks.data.map((c): Item => ({ kind: 'cook', id: c.id, name: c.title.trim() || t('drafts.untitled'), deletedAt: c.deleted_at as string })),
        ...wishes.data.map((w): Item => ({ kind: 'wish', id: w.id, name: w.title, deletedAt: w.deleted_at as string })),
      ]
        .filter((i) => new Date(i.deletedAt).getTime() + days.data * DAY_MS > Date.now())
        .sort((a, b) => b.deletedAt.localeCompare(a.deletedAt))
    : [];

  const restore = async (item: Item) => {
    try {
      if (item.kind === 'cook') {
        await restoreCook(item.id);
        track('cook.restored');
      } else await restoreWish(item.id);
      await queryClient.invalidateQueries();
      toast(t('trash.restored'));
    } catch {
      toast(t('trash.restoreFailed'));
    }
  };

  return (
    <SubPage title={t('trash.title')}>
      {failed ? (
        <p role="alert" className="m-0 text-caption text-error">{t('trash.loadError')}</p>
      ) : !ready ? (
        <RowsSkeleton short />
      ) : items.length === 0 ? (
        <p className="m-0 py-6 text-center text-caption text-ink-muted">{t('trash.empty')}</p>
      ) : (
        <div className="flex flex-col gap-2">
          <ListGroup>
            {items.map((i) => (
              <div key={`${i.kind}-${i.id}`} className="flex min-h-[64px] items-center gap-3 px-3 py-2">
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <b className="truncate text-list">{i.name}</b>
                  <span className="text-small text-ink-muted">
                    {t(`trash.kind.${i.kind}`)}・
                    {t('trash.until', { day: dayLabelFromTimestamp(new Date(new Date(i.deletedAt).getTime() + days.data * DAY_MS).toISOString()) })}
                  </span>
                </span>
                <Button variant="secondary" onClick={() => void restore(i)}>{t('trash.restore')}</Button>
              </div>
            ))}
          </ListGroup>
          <p className="m-0 text-small text-ink-muted">{t('trash.hint')}</p>
        </div>
      )}
    </SubPage>
  );
}
