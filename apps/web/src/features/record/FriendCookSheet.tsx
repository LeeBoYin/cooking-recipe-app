import { useInfiniteQuery } from '@tanstack/react-query';
import { useSession } from '../../data/auth.ts';
import { listFriendCooks, type FriendCook, type FriendCooksPage } from '../../data/cooks.ts';
import { usePhotoUrls } from '../../data/hooks.ts';
import { t } from '../../i18n/index.ts';
import { Button } from '../../ui/Button.tsx';
import { Sheet } from '../../ui/Sheet.tsx';
import { dayLabel } from '../mine/model.ts';

// 看得到的朋友的紀錄，新的在前（誰看得到由資料庫判斷）
export function useFriendCooks() {
  const userId = useSession()?.user.id;
  return useInfiniteQuery({
    queryKey: ['friend-cooks', userId],
    enabled: !!userId,
    initialPageParam: null as FriendCooksPage['next'],
    queryFn: ({ pageParam }) => listFriendCooks(userId as string, pageParam),
    getNextPageParam: (last) => last.next,
  });
}

// 17〈「參考了」與「用了」區塊〉：「＋ 接著朋友做的…」的面板。點一下就加上並關掉
export function FriendCookSheet({ onPick, onClose }: { onPick: (cook: FriendCook) => void; onClose: () => void }) {
  const query = useFriendCooks();
  const items = query.data?.pages.flatMap((p) => p.items) ?? [];
  const urls = usePhotoUrls(items.flatMap((i) => (i.thumb_path ? [i.thumb_path] : [])));
  return (
    <Sheet label={t('record.continue.pickTitle')} onClose={onClose} size="tall">
      {(close) => (
        <div className="flex flex-col gap-3">
          <h2 className="m-0 text-card-title font-bold">{t('record.continue.pickTitle')}</h2>
          {query.isError ? (
            <p role="alert" className="m-0 text-caption text-error">{t('mine.loadError')}</p>
          ) : !query.data ? (
            <p className="m-0 text-caption text-ink-muted">{t('common.loading')}</p>
          ) : (
            <>
              {items.length === 0 && <p className="m-0 text-caption text-ink-muted">{t('record.continue.empty')}</p>}
              <ul className="m-0 flex list-none flex-col p-0">
                {items.map((c) => {
                  const url = c.thumb_path ? urls.data?.[c.thumb_path] : undefined;
                  const date = dayLabel(c.cooked_on);
                  return (
                    <li key={c.id}>
                      <button
                        type="button"
                        onClick={() => { onPick(c); close(); }}
                        className="flex min-h-14 w-full items-center gap-3 border-0 bg-transparent px-0 py-1 text-left font-[inherit]"
                      >
                        <span className="size-10 shrink-0 overflow-hidden rounded-tag bg-surface-2">
                          {url && <img src={url} alt="" loading="lazy" className="size-full object-cover" />}
                        </span>
                        <span className="flex min-w-0 flex-col">
                          <span className="truncate text-list text-ink">{c.title}</span>
                          <span className="text-small text-ink-muted">
                            {c.author_name ? t('record.continue.by', { name: c.author_name, date }) : date}
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
              {query.hasNextPage && (
                <Button variant="secondary" disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>
                  {t('mine.wall.more')}
                </Button>
              )}
            </>
          )}
        </div>
      )}
    </Sheet>
  );
}
