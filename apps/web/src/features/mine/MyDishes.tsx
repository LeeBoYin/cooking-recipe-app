import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { listMyDishes, type MyDish } from '../../data/cooks.ts';
import { usePhotoUrls } from '../../data/hooks.ts';
import { t } from '../../i18n/index.ts';
import { DishGridSkeleton } from '../../ui/Skeleton.tsx';
import { Icon } from '../shell/Icon.tsx';
import { dishSubtitle, isStarredCover } from './model.ts';
import { RecordEmpty } from './RecordEmpty.tsx';
import { SeenImg } from '../../ui/SeenImg.tsx';

// 「我的」的「我的菜」分頁：兩欄方格，標星的那次當封面（02 資訊架構、17 畫面 8）
export function MyDishes() {
  const dishes = useQuery({ queryKey: ['my-dishes'], queryFn: listMyDishes });

  if (dishes.isError && !dishes.data) return <p role="alert" className="m-0 text-caption text-error">{t('mine.loadError')}</p>;
  if (!dishes.data) return <DishGridSkeleton />;
  if (dishes.data.length === 0) return <RecordEmpty />;
  return <DishGrid dishes={dishes.data} />;
}

// 每道菜的兩欄方格：「我的菜」和朋友頁面的「做過的」共用
export function DishGrid({ dishes }: { dishes: MyDish[] }) {
  const urls = usePhotoUrls(dishes.flatMap((d) => (d.cover_thumb_path ? [d.cover_thumb_path] : [])));
  return (
    <ul className="m-0 grid list-none grid-cols-2 gap-3 p-0">
      {dishes.map((d) => (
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
        {url && <SeenImg src={url} alt="" className="size-full object-cover" />}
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
      <span className="flex min-w-0 flex-col gap-0.5">
        <b className="truncate text-list leading-tight">{name}</b>
        <span className="truncate text-small leading-tight text-ink-muted">{dishSubtitle(dish)}</span>
      </span>
    </Link>
  );
}
