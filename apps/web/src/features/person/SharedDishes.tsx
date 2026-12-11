import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { usePhotoUrls } from '../../data/hooks.ts';
import { listSharedDishes, type SharedDish, type SharedItem, type SharedKind } from '../../data/person.ts';
import { t, type PlainTextKey } from '../../i18n/index.ts';
import { ListGroup } from '../../ui/ListGroup.tsx';
import { SeenImg } from '../../ui/SeenImg.tsx';
import { RowsSkeleton } from '../../ui/Skeleton.tsx';
import { EmptyState } from '../shell/EmptyState.tsx';

const GROUPS: { kind: SharedKind; title: PlainTextKey }[] = [
  { kind: 'both_cooked', title: 'person.us.bothCooked' },
  { kind: 'i_cooked_they_want', title: 'person.us.iCooked' },
  { kind: 'they_cooked_i_want', title: 'person.us.theyCooked' },
  { kind: 'both_want', title: 'person.us.bothWant' },
];

// 11c「我們之間」（02 I）：最多四組，一路往下捲，沒有切換或篩選；不顯示數字
export function SharedDishes({ userId, name }: { userId: string; name: string }) {
  // 'published-cooks' 開頭：發紀錄、「我也想做」之後既有的 invalidate 會一起讓這份清單重讀
  const dishes = useQuery({ queryKey: ['published-cooks', 'shared-dishes', userId], queryFn: () => listSharedDishes(userId) });
  const urls = usePhotoUrls(
    (dishes.data ?? []).flatMap((d) => [d.theirs.thumbPath, d.mine.thumbPath]).filter((p): p is string => p !== null),
  );
  if (!dishes.data) {
    return dishes.isError ? <p role="alert" className="m-0 text-caption text-error">{t('person.loadError')}</p> : <RowsSkeleton />;
  }
  if (dishes.data.length === 0) return <EmptyState compact body={t('person.empty.us')} />;
  return (
    <div className="flex flex-col gap-6 pt-2">
      {GROUPS.map((group) => {
        const rows = dishes.data.filter((d) => d.kind === group.kind);
        if (rows.length === 0) return null;
        return (
          <section key={group.kind} className="flex flex-col gap-2">
            <h2 className="m-0 text-caption font-bold">{t(group.title)}</h2>
            <ListGroup>
              {rows.map((dish) => (
                <Row key={dish.key} dish={dish} name={name} urls={urls.data} />
              ))}
            </ListGroup>
          </section>
        );
      })}
    </div>
  );
}

const itemPath = (item: SharedItem) => (item.cookId ? `/cook/${item.cookId}` : `/post/${item.wishId}`);

// 點菜名進他的那一筆，點縮圖進那一邊的那一筆（左邊他的、右邊我的）
function Row({ dish, name, urls }: { dish: SharedDish; name: string; urls: Record<string, string> | undefined }) {
  return (
    <div className="flex items-center gap-2 py-2 pr-3">
      <Link to={itemPath(dish.theirs)} className="flex min-h-11 min-w-0 flex-1 items-center pl-3 text-body font-bold text-ink no-underline">
        <span className="line-clamp-2 break-words">{dish.name}</span>
      </Link>
      {[
        { item: dish.theirs, label: t('person.us.theirs', { name, dish: dish.name }) },
        { item: dish.mine, label: t('person.us.mine', { dish: dish.name }) },
      ].map(({ item, label }, i) => (
        <Link key={i} to={itemPath(item)} aria-label={label} className="block size-10 shrink-0 no-underline">
          <Thumb item={item} dishName={dish.name} urls={urls} />
        </Link>
      ))}
    </div>
  );
}

// 照片或祖先的縮圖；都沒有（或載入失敗）是 surface-2 底加菜名的第一個字
function Thumb({ item, dishName, urls }: { item: SharedItem; dishName: string; urls: Record<string, string> | undefined }) {
  const [broken, setBroken] = useState(false);
  const src = item.thumbPath ? urls?.[item.thumbPath] : (item.thumbUrl ?? undefined);
  return (
    <span className="grid size-10 place-items-center overflow-hidden rounded-thumb bg-surface-2 text-body font-bold text-ink-muted">
      {src && !broken ? (
        <SeenImg src={src} alt="" referrerPolicy="no-referrer" onError={() => setBroken(true)} className="size-full object-cover" />
      ) : item.thumbPath && !broken ? null : ( // 照片還在簽網址：先空著，不閃一下字
        <span aria-hidden="true">{Array.from(dishName)[0]}</span>
      )}
    </span>
  );
}
