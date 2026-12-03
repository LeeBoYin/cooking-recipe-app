import { useState } from 'react';
import { useSession } from '../../data/auth.ts';
import { usePhotoUrls } from '../../data/hooks.ts';
import { t } from '../../i18n/index.ts';
import { Button } from '../../ui/Button.tsx';
import { Sheet } from '../../ui/Sheet.tsx';
import { Tabs } from '../../ui/Tabs.tsx';
import { useFeed } from '../feed/useFeed.ts';
import { usePublishedCooks } from '../mine/PublishedCooks.tsx';
import { canPickUse, fromCook, fromFeedCook, type UsedItem } from './model.ts';
import { UsedCookRow } from './UsedCookRow.tsx';

type Source = 'mine' | 'friends';

// 17〈「參考了」區塊〉：「＋ 用了…」從下方滑出的面板。「我的」是自己已經發佈的紀錄，「朋友的」是動態裡看得到的朋友的紀錄；
// 最近做的在前，點一下就加上並關掉；已經選的不列、自己本身與比這一筆晚做的也不列
export function UsesSheet({
  selfId,
  cookedOn,
  selected,
  onPick,
  onClose,
}: {
  selfId: string;
  cookedOn: string;
  selected: UsedItem[];
  onPick: (item: UsedItem) => void;
  onClose: () => void;
}) {
  const [source, setSource] = useState<Source>('mine');
  const mine = usePublishedCooks();
  const feed = useFeed();
  const userId = useSession()?.user.id;
  const mineItems = (mine.data?.pages.flatMap((p) => p.items) ?? []).map(({ cook, thumb_path }) => fromCook(cook, thumb_path));
  // 動態裡別人的紀錄；看得到才會在動態裡（朋友設了不看動態的不在）
  const friendItems = (feed.data?.pages.flatMap((p) => p.items) ?? []).flatMap((i) =>
    i.kind === 'cook' && i.authorId !== userId ? [fromFeedCook(i)] : [],
  );
  const query = source === 'mine' ? mine : feed;
  const all = source === 'mine' ? mineItems : friendItems;
  const items = all.filter((i) => i.cookId && i.cookedOn && canPickUse({ id: i.cookId, cooked_on: i.cookedOn }, { selfId, cookedOn, selected }));
  const urls = usePhotoUrls(items.flatMap((i) => (i.thumbPath ? [i.thumbPath] : [])));

  return (
    <Sheet label={t('record.uses.title')} onClose={onClose} size="tall">
      {(close) => (
        <div className="flex flex-col gap-3">
          <h2 className="m-0 text-card-title font-bold">{t('record.uses.title')}</h2>
          <Tabs
            variant="segmented"
            label={t('record.uses.source')}
            value={source}
            onChange={setSource}
            items={[
              { id: 'mine', label: t('record.uses.mine') },
              { id: 'friends', label: t('record.uses.friends') },
            ]}
          />
          {query.isError ? (
            <p role="alert" className="m-0 text-caption text-error">{t('mine.loadError')}</p>
          ) : !query.data ? (
            <p className="m-0 text-caption text-ink-muted">{t('common.loading')}</p>
          ) : (
            <>
              {items.length === 0 && !query.hasNextPage && (
                <p className="m-0 text-caption text-ink-muted">{t(source === 'mine' ? 'record.uses.empty' : 'record.uses.emptyFriends')}</p>
              )}
              <ul className="m-0 flex list-none flex-col p-0">
                {items.map((item) => (
                  <li key={item.key}>
                    <button
                      type="button"
                      onClick={() => { onPick(item); close(); }}
                      className="flex min-h-14 w-full items-center border-0 bg-transparent px-0 py-1 text-left font-[inherit]"
                    >
                      <UsedCookRow item={item} url={item.thumbPath ? urls.data?.[item.thumbPath] : undefined} />
                    </button>
                  </li>
                ))}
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
