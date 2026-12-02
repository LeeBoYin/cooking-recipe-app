import { usePhotoUrls } from '../../data/hooks.ts';
import { t } from '../../i18n/index.ts';
import { Button } from '../../ui/Button.tsx';
import { Sheet } from '../../ui/Sheet.tsx';
import { usePublishedCooks } from '../mine/PublishedCooks.tsx';
import { canPickUse, fromCook, type UsedItem } from './model.ts';
import { UsedCookRow } from './UsedCookRow.tsx';

// 17〈「參考了」區塊〉：「＋ 用了我做的…」從下方滑出的面板。自己已經發佈的紀錄，最近做的在前，
// 點一下就加上並關掉；已經選的不列、自己本身與比這一筆晚做的也不列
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
  const cooks = usePublishedCooks();
  const all = cooks.data?.pages.flatMap((p) => p.items) ?? [];
  const items = all.filter(({ cook }) => canPickUse(cook, { selfId, cookedOn, selected }));
  const urls = usePhotoUrls(items.flatMap((i) => (i.thumb_path ? [i.thumb_path] : [])));

  return (
    <Sheet label={t('record.uses.title')} onClose={onClose} size="tall">
      {(close) => (
        <div className="flex flex-col gap-3">
          <h2 className="m-0 text-card-title font-bold">{t('record.uses.title')}</h2>
          {cooks.isError ? (
            <p role="alert" className="m-0 text-caption text-error">{t('mine.loadError')}</p>
          ) : !cooks.data ? (
            <p className="m-0 text-caption text-ink-muted">{t('common.loading')}</p>
          ) : (
            <>
              {items.length === 0 && !cooks.hasNextPage && <p className="m-0 text-caption text-ink-muted">{t('record.uses.empty')}</p>}
              <ul className="m-0 flex list-none flex-col p-0">
                {items.map(({ cook, thumb_path }) => (
                  <li key={cook.id}>
                    <button
                      type="button"
                      onClick={() => { onPick(fromCook(cook, thumb_path)); close(); }}
                      className="flex min-h-14 w-full items-center border-0 bg-transparent px-0 py-1 text-left font-[inherit]"
                    >
                      <UsedCookRow item={fromCook(cook, thumb_path)} url={thumb_path ? urls.data?.[thumb_path] : undefined} />
                    </button>
                  </li>
                ))}
              </ul>
              {cooks.hasNextPage && (
                <Button variant="secondary" disabled={cooks.isFetchingNextPage} onClick={() => void cooks.fetchNextPage()}>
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
