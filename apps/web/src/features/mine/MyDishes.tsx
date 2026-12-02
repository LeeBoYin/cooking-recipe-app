import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { listMyDishes, type MyDish } from '../../data/cooks.ts';
import { usePhotoUrls } from '../../data/hooks.ts';
import { t } from '../../i18n/index.ts';
import { Icon } from '../shell/Icon.tsx';
import { dishSubtitle, isStarredCover } from './model.ts';

// 「我的」的「我的菜」分頁：兩欄方格，標星的那次當封面（02 資訊架構、17 畫面 8）
export function MyDishes() {
  const dishes = useQuery({ queryKey: ['my-dishes'], queryFn: listMyDishes });
  const paths = (dishes.data ?? []).flatMap((d) => (d.cover_thumb_path ? [d.cover_thumb_path] : []));
  const urls = usePhotoUrls(paths);

  if (dishes.isError) return <p role="alert" className="m-0 text-caption text-error">{t('mine.loadError')}</p>;
  if (!dishes.data) return <p className="m-0 text-caption text-ink-muted">{t('common.loading')}</p>;
  if (dishes.data.length === 0) return <p className="m-0 py-6 text-center text-caption text-ink-muted">{t('mine.empty')}</p>;

  return (
    <ul className="m-0 grid list-none grid-cols-2 gap-3 p-0">
      {dishes.data.map((d) => (
        <li key={d.group_key}>
          <DishTile dish={d} url={d.cover_thumb_path ? urls.data?.[d.cover_thumb_path] : undefined} />
        </li>
      ))}
    </ul>
  );
}

function DishTile({ dish, url }: { dish: MyDish; url: string | undefined }) {
  const versionId = dish.versions[0]?.version_id ?? '';
  const name = dish.dish_name ?? dish.last_title;
  return (
    <Link to={`/history/${versionId}`} className="flex flex-col gap-1.5 text-ink no-underline">
      <span className="relative block aspect-square overflow-hidden rounded-card bg-surface">
        {url && <img src={url} alt="" loading="lazy" className="size-full object-cover" />}
        {isStarredCover(dish) && (
          <span
            role="img"
            aria-label={t('mine.starred')}
            className="absolute top-1.5 right-1.5 grid size-7 place-items-center rounded-full bg-bg/80 text-brand-text"
          >
            <Icon name="star" size={16} className="fill-current" />
          </span>
        )}
      </span>
      <b className="truncate text-list">{name}</b>
      <span className="truncate text-small text-ink-muted">{dishSubtitle(dish)}</span>
    </Link>
  );
}
