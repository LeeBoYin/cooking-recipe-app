import type { MyDish } from '../../data/cooks.ts';
import { usePhotoUrls } from '../../data/hooks.ts';
import { t } from '../../i18n/index.ts';
import { Sheet } from '../../ui/Sheet.tsx';
import { DishThumb, lastDoneLabel } from './DishThumb.tsx';

// 菜名右邊的「從我的菜選」：一道菜一列，最近做的在前面；不放搜尋框
export function MyDishSheet({ dishes, onPick, onClose }: { dishes: readonly MyDish[]; onPick: (dish: MyDish) => void; onClose: () => void }) {
  const urls = usePhotoUrls(dishes.flatMap((d) => (d.cover_thumb_path ? [d.cover_thumb_path] : [])));
  return (
    <Sheet label={t('record.mine.title')} onClose={onClose}>
      {(close) => (
        <div className="flex flex-col gap-3">
          <h2 className="m-0 text-card-title font-bold">{t('record.mine.title')}</h2>
          <ul className="m-0 max-h-[60vh] list-none overflow-y-auto rounded-card bg-surface p-0 [&>li+li]:border-t [&>li+li]:border-solid [&>li+li]:border-divider">
            {dishes.map((d) => (
              <li key={d.group_key}>
                <button
                  type="button"
                  onClick={() => { onPick(d); close(); }}
                  className="flex min-h-12 w-full items-center gap-3 border-0 bg-transparent px-3 py-2 text-left font-[inherit]"
                >
                  <DishThumb url={d.cover_thumb_path ? urls.data?.[d.cover_thumb_path] : undefined} size={36} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-list text-ink">{d.last_title}</span>
                    <span className="block text-small text-ink-muted">{lastDoneLabel(d.last_cooked_on)}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Sheet>
  );
}
