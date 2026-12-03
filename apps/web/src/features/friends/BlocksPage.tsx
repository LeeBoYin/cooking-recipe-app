import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { listBlocks, unblockUser, type BlockedUser } from '../../data/friends.ts';
import { t } from '../../i18n/index.ts';
import { Button } from '../../ui/Button.tsx';
import { ListGroup } from '../../ui/ListGroup.tsx';
import { RowsSkeleton } from '../../ui/Skeleton.tsx';
import { Avatar } from '../me/Avatar.tsx';
import { SubPage } from '../shell/SubPage.tsx';
import { useToast } from '../shell/Toast.tsx';
import { BLOCKS_KEY } from './queries.ts';

// 「我 → 好友 → 封鎖清單」（02 I）：只有封鎖的人看得到這份清單，對方不知道。
// 互相封鎖之後看不到對方的頭像，所以只顯示暱稱與第一個字。
export function BlocksPage() {
  const blocks = useQuery({ queryKey: BLOCKS_KEY, queryFn: listBlocks });
  return (
    <SubPage title={t('blocks.title')}>
      {blocks.isError ? (
        <p role="alert" className="m-0 text-caption text-error">{t('blocks.loadError')}</p>
      ) : !blocks.data ? (
        <RowsSkeleton />
      ) : (
        <div className="flex flex-col gap-3">
          {blocks.data.length === 0 ? (
            <p className="m-0 py-4 text-center text-caption text-ink-muted">{t('blocks.empty')}</p>
          ) : (
            <ListGroup>
              {blocks.data.map((b) => (
                <BlockRow key={b.userId} blocked={b} />
              ))}
            </ListGroup>
          )}
          <p className="m-0 text-small text-ink-muted">{t('blocks.hint')}</p>
        </div>
      )}
    </SubPage>
  );
}

function BlockRow({ blocked }: { blocked: BlockedUser }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const unblock = useMutation({
    mutationFn: () => unblockUser(blocked.userId),
    onSuccess: () => toast(t('blocks.unblocked', { name: blocked.displayName })),
    onError: () => toast(t('friends.actionFailed')),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: BLOCKS_KEY }),
  });
  return (
    <div className="flex min-h-[64px] items-center gap-3 px-3">
      <Avatar name={blocked.displayName} size={44} />
      <b className="min-w-0 flex-1 truncate text-list">{blocked.displayName}</b>
      <Button variant="text" disabled={unblock.isPending} onClick={() => unblock.mutate()}>
        {t('blocks.unblock')}
      </Button>
    </div>
  );
}
