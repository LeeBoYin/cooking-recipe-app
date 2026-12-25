import { Link } from 'react-router';
import type { PublishedCook } from '../../data/cooks.ts';
import { usePhotoUrls } from '../../data/hooks.ts';
import { rememberPhotoHint } from '../../data/photoHints.ts';
import { usePrefetchCookOnPress } from '../../data/usePrefetchCookOnPress.ts';
import { t } from '../../i18n/index.ts';
import { WallSkeleton } from '../../ui/Skeleton.tsx';
import { groupByMonth, monthLabel } from './model.ts';
import { usePublishedCooks } from './PublishedCooks.tsx';
import { RecordEmpty } from './RecordEmpty.tsx';
import { LoadMore } from '../../ui/LoadMore.tsx';
import { SeenImg } from '../../ui/SeenImg.tsx';

// 「我的菜」的「每一次」：每一筆已發佈的紀錄一格，三欄照片牆，做的日期新的在前，每個月一條分隔線（02 資訊架構、17 畫面 9）
export function CookWall() {
  const cooks = usePublishedCooks();
  if (cooks.isError && !cooks.data) return <p role="alert" className="m-0 text-caption text-error">{t('mine.loadError')}</p>;
  if (!cooks.data) return <WallSkeleton />;
  if (!cooks.data.pages.some((p) => p.items.length > 0)) return <RecordEmpty />;
  return <CookWallGrid cooks={cooks} />;
}

// 照片牆：「我的菜」和朋友頁面的「每一次」共用
export function CookWallGrid({ cooks }: { cooks: ReturnType<typeof usePublishedCooks> }) {
  const items = cooks.data?.pages.flatMap((p) => p.items) ?? [];
  const urls = usePhotoUrls(items.flatMap((i) => (i.thumb_path ? [i.thumb_path] : [])));

  return (
    <div className="flex flex-col gap-3">
      {groupByMonth(items, (i) => i.cook.cooked_on).map((group) => (
        <section key={group.month} className="flex flex-col gap-2">
          <h2 className="m-0 flex items-center gap-2 text-small font-normal text-ink-muted">
            {monthLabel(`${group.month}-01`)}
            <span aria-hidden className="flex-1 border-0 border-t border-solid border-divider" />
          </h2>
          <ul className="m-0 grid list-none grid-cols-3 gap-1 p-0">
            {group.items.map((item) => (
              <WallTile key={item.cook.id} item={item} url={item.thumb_path ? urls.data?.[item.thumb_path] : undefined} />
            ))}
          </ul>
        </section>
      ))}
      <LoadMore query={cooks} />
    </div>
  );
}

function WallTile({ item, url }: { item: PublishedCook; url: string | undefined }) {
  const { cook } = item;
  const prefetch = usePrefetchCookOnPress(cook.id);
  return (
    <li>
      <Link
        to={`/cook/${cook.id}`}
        aria-label={cook.title}
        onClick={() => rememberPhotoHint(cook.id, { title: cook.title, photos: item.photos })}
        {...prefetch}
        className="relative block aspect-square overflow-hidden rounded-tag bg-surface"
      >
        {url && <SeenImg src={url} alt="" className="size-full object-cover" />}
      </Link>
    </li>
  );
}
