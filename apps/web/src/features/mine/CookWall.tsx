import { Link } from 'react-router';
import { usePhotoUrls } from '../../data/hooks.ts';
import { t } from '../../i18n/index.ts';
import { Button } from '../../ui/Button.tsx';
import { usePublishedCooks } from './PublishedCooks.tsx';

// 「我的菜」的「每一次」：每一筆已發佈的紀錄一格，三欄照片牆，新的在前（02 資訊架構、17 畫面 9）
export function CookWall() {
  const cooks = usePublishedCooks();
  const items = cooks.data?.pages.flatMap((p) => p.items) ?? [];
  const urls = usePhotoUrls(items.flatMap((i) => (i.thumb_path ? [i.thumb_path] : [])));

  if (cooks.isError) return <p role="alert" className="m-0 text-caption text-error">{t('mine.loadError')}</p>;
  if (!cooks.data) return <p className="m-0 text-caption text-ink-muted">{t('common.loading')}</p>;
  if (items.length === 0) return <p className="m-0 py-6 text-center text-caption text-ink-muted">{t('mine.wall.empty')}</p>;

  return (
    <div className="flex flex-col gap-3">
      <ul className="m-0 grid list-none grid-cols-3 gap-1 p-0">
        {items.map(({ cook, thumb_path }) => {
          const url = thumb_path ? urls.data?.[thumb_path] : undefined;
          return (
            <li key={cook.id}>
              <Link
                to={`/cook/${cook.id}`}
                aria-label={cook.title}
                className="relative block aspect-square overflow-hidden rounded-tag bg-surface"
              >
                {url && <img src={url} alt="" loading="lazy" className="size-full object-cover" />}
              </Link>
            </li>
          );
        })}
      </ul>
      {cooks.hasNextPage && (
        <Button variant="secondary" disabled={cooks.isFetchingNextPage} onClick={() => void cooks.fetchNextPage()}>
          {t('mine.wall.more')}
        </Button>
      )}
    </div>
  );
}
