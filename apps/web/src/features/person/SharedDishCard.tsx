import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { usePhotoUrls } from '../../data/hooks.ts';
import type { SharedDish, SharedItem } from '../../data/person.ts';
import { t } from '../../i18n/index.ts';
import { SeenImg } from '../../ui/SeenImg.tsx';
import { useWishSourceRef } from '../feed/FeedCards.tsx';
import { AncestorCard } from '../links/AncestorCard.tsx';
import { Icon, type IconName } from '../shell/Icon.tsx';
import { SourceCookCard } from '../wish/SourceCookCard.tsx';
import { dateText } from '../wish/WishList.tsx';

// 17 畫面 11c、11d「我們之間」的卡片（02 I）：一道菜一張，四組長得不一樣，要看的直接放在卡片上。
// 卡片上沒有任何動作按鈕；點哪一邊就進那一邊的那一筆，點菜名進他的那一筆。
export function SharedCards({ dishes, name }: { dishes: SharedDish[]; name: string }) {
  const urls = usePhotoUrls(
    dishes.flatMap((d) => [d.theirs.thumbPath, d.mine.thumbPath]).filter((p): p is string => p !== null),
  );
  return (
    <ul className="m-0 flex list-none flex-col gap-2 p-0">
      {dishes.map((dish) => (
        <li key={dish.key} className="flex flex-col gap-2 rounded-card bg-surface p-3">
          <Card dish={dish} name={name} urls={urls.data} />
        </li>
      ))}
    </ul>
  );
}

interface CardProps {
  dish: SharedDish;
  name: string;
  urls: Record<string, string> | undefined;
}

function Card(props: CardProps) {
  switch (props.dish.kind) {
    case 'both_cooked':
      return <BothCooked {...props} />;
    case 'i_cooked_they_want':
      return <ICooked {...props} />;
    case 'they_cooked_i_want':
      return <TheyCooked {...props} />;
    case 'both_want':
      return <BothWant {...props} />;
  }
}

const itemPath = (item: SharedItem) => (item.cookId ? `/cook/${item.cookId}` : `/post/${item.wishId}`);
const day = (item: SharedItem) => dateText(new Date(item.at));
// 做過的那一邊沒有縮圖時：只標成做過了的是想做，用想做圖示；紀錄用鍋子
const doneIcon = (item: SharedItem): IconName => (item.markedOnly ? 'bulb' : 'pot');

function DishName({ dish }: { dish: SharedDish }) {
  return (
    <Link to={itemPath(dish.theirs)} className="text-body font-bold text-ink no-underline">
      <span className="line-clamp-2 break-words">{dish.name}</span>
    </Link>
  );
}

const TITLE = 'text-tab font-bold text-ink';
const MUTED = 'text-tab break-words text-ink-muted';

// 照片或祖先的縮圖；都沒有（或載入失敗）是 surface-2 底加圖示
function Thumb({
  item,
  urls,
  icon,
  className,
}: {
  item: SharedItem;
  urls: Record<string, string> | undefined;
  icon: IconName;
  className: string;
}) {
  const [broken, setBroken] = useState(false);
  const src = item.thumbPath ? urls?.[item.thumbPath] : (item.thumbUrl ?? undefined);
  return (
    <span className={`grid shrink-0 place-items-center overflow-hidden bg-surface-2 text-ink-muted ${className}`}>
      {src && !broken ? (
        <SeenImg src={src} alt="" referrerPolicy="no-referrer" onError={() => setBroken(true)} className="col-start-1 row-start-1 size-full min-h-0 object-cover" />
      ) : item.thumbPath && !broken ? null : ( // 照片還在簽網址：先空著，不閃一下圖示
        <Icon name={icon} size={20} />
      )}
    </span>
  );
}

// 40px 方形、粗體一行、小字一行
function SideRow({ item, thumb, title, line }: { item: SharedItem; thumb?: ReactNode; title: string; line?: string | null }) {
  return (
    <Link to={itemPath(item)} className="flex min-h-11 items-center gap-2 no-underline">
      {thumb}
      <span className="flex min-w-0 flex-1 flex-col">
        <b className={TITLE}>{title}</b>
        {line && <span className="truncate text-tab text-ink-muted">{line}</span>}
      </span>
    </Link>
  );
}

const DIVIDED = 'border-t border-solid border-line pt-2';

// 你們都做過：兩張代表照左右並排（左邊他的、右邊你的）
function BothCooked({ dish, name, urls }: CardProps) {
  const sides = [
    { item: dish.theirs, marked: t('person.us.theyMarked', { name }), by: t('person.us.by', { name, date: day(dish.theirs) }) },
    { item: dish.mine, marked: t('person.us.iMarked'), by: t('person.us.byMe', { date: day(dish.mine) }) },
  ];
  return (
    <>
      <DishName dish={dish} />
      <div className="grid grid-cols-2 items-start gap-2">
        {sides.map(({ item, marked, by }, i) => (
          <Link key={i} to={itemPath(item)} className="flex min-w-0 flex-col gap-1 no-underline">
            <Thumb item={item} urls={urls} icon={doneIcon(item)} className="aspect-square w-full rounded-card" />
            <b className={TITLE}>{item.markedOnly ? marked : by}</b>
            {item.excerpt && <span className={`line-clamp-2 ${MUTED}`}>{item.excerpt}</span>}
          </Link>
        ))}
      </div>
    </>
  );
}

// 你做過，可以分享給他：上面是他的想做，下面一列是你的那一筆
function ICooked({ dish, name, urls }: CardProps) {
  const { theirs, mine } = dish;
  return (
    <>
      <DishName dish={dish} />
      {theirs.wishText && (
        <Link to={itemPath(theirs)} className="text-caption text-ink-muted no-underline">
          <span className="line-clamp-2 break-words">{t('person.us.theirWantText', { name, text: theirs.wishText })}</span>
        </Link>
      )}
      {theirs.ancestor ? (
        <AncestorCard ancestor={theirs.ancestor} />
      ) : (
        theirs.sourceCookId && <SourceCook cookId={theirs.sourceCookId} />
      )}
      <div className={DIVIDED}>
        {mine.markedOnly ? (
          <SideRow item={mine} title={t('person.us.iMarked')} />
        ) : (
          <SideRow
            item={mine}
            thumb={<Thumb item={mine} urls={urls} icon="pot" className="size-10 rounded-thumb" />}
            title={t('person.us.iCookedOn', { date: day(mine) })}
            line={mine.excerpt}
          />
        )}
      </div>
    </>
  );
}

function SourceCook({ cookId }: { cookId: string }) {
  const ref = useWishSourceRef(cookId);
  return ref.data ? <SourceCookCard cookRef={ref.data} /> : null;
}

// 他做過，可以問問他：他的代表照與做法和心得最大，下面一列是你的想做
function TheyCooked({ dish, name, urls }: CardProps) {
  const { theirs, mine } = dish;
  return (
    <>
      <div className="flex items-start gap-3">
        <Link to={itemPath(theirs)} aria-label={t('person.us.theirs', { name, dish: dish.name })} className="block shrink-0 no-underline">
          <Thumb item={theirs} urls={urls} icon={doneIcon(theirs)} className="size-28 rounded-card" />
        </Link>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <DishName dish={dish} />
          <Link to={itemPath(theirs)} className="flex flex-col gap-1 no-underline">
            <b className={TITLE}>
              {theirs.markedOnly ? t('person.us.theyMarked', { name }) : t('person.us.by', { name, date: day(theirs) })}
            </b>
            {theirs.excerpt && <span className={`line-clamp-4 ${MUTED}`}>{theirs.excerpt}</span>}
          </Link>
        </div>
      </div>
      <div className={DIVIDED}>
        <SideRow
          item={mine}
          thumb={<Thumb item={mine} urls={urls} icon="bulb" className="size-10 rounded-thumb" />}
          title={t('person.us.iWantOn', { date: day(mine) })}
          line={mine.wishText}
        />
      </div>
    </>
  );
}

// 你們都想做：收的是同一個網址時只放一張大的祖先卡片；不同時兩邊各一列
function BothWant({ dish, name, urls }: CardProps) {
  const { theirs, mine } = dish;
  if (theirs.ancestor && theirs.ancestor.id === mine.ancestor?.id) {
    return (
      <>
        <DishName dish={dish} />
        <AncestorCard ancestor={theirs.ancestor} large />
        <p className="m-0 flex items-center gap-1 text-tab text-ink-muted">
          <Icon name="people" size={16} />
          {t('person.us.sameLink')}
        </p>
      </>
    );
  }
  const row = (item: SharedItem, title: string) => (
    <SideRow
      item={item}
      thumb={<Thumb item={item} urls={urls} icon="bulb" className="size-10 rounded-thumb" />}
      title={title}
      line={item.ancestor ? (item.ancestor.site_name ?? item.ancestor.domain) : item.wishText}
    />
  );
  return (
    <>
      <DishName dish={dish} />
      {row(theirs, t('person.us.theyWant', { name }))}
      <div className={DIVIDED}>{row(mine, t('person.us.iWant'))}</div>
    </>
  );
}
