// 同一天的分享收成一張（02 G、17〈同一天的分享收成一張〉）的內容：料理紀錄是照片牆，想做是清單，每一道點了進去互動。
// 不放進啟動檔（groupBody.ts）；外框與頭像列在 FeedCards.tsx 的 GroupCard。
// 不要從這裡匯入 FeedCards.tsx：打包工具會把啟動檔切碎，啟動要下載的反而變多
import { useState } from 'react';
import { Link } from 'react-router';
import { useSession } from '../../data/auth.ts';
import type { FeedCookItem, FeedWishItem } from '../../data/feed.ts';
import { usePhotoUrls } from '../../data/hooks.ts';
import { rememberPhotoHint } from '../../data/photoHints.ts';
import { usePrefetchCookOnPress } from '../../data/usePrefetchCookOnPress.ts';
import { t } from '../../i18n/index.ts';
import { SeenImg } from '../../ui/SeenImg.tsx';
import { Icon } from '../shell/Icon.tsx';
import { useWishSourceRef } from '../wish/queries.ts';
import { wallRows, type FeedGroup } from './feedGroups.ts';

type Urls = Record<string, string> | undefined;

export function FeedGroupBody({ group, urls }: { group: FeedGroup; urls: Urls }) {
  if (group.type === 'cooks') return <PhotoWall items={group.items} newIds={group.newIds} urls={urls} />;
  return (
    <ul className="-mx-4 m-0 flex list-none flex-col p-0">
      {group.items.map((item) => (
        <WishRow key={item.postId} item={item} isNew={group.newIds.has(item.postId)} />
      ))}
    </ul>
  );
}

// 「阿美的紅燒肉」，自己的寫「你的紅燒肉」
function useDishName(authorId: string, authorName: string, dish: string): string {
  const me = useSession()?.user.id;
  return t('feed.wish.titleFrom', { name: authorId === me ? t('feed.wish.originYou') : authorName, dish });
}

const linkName = (name: string, isNew: boolean) => (isNew ? `${name}${t('feed.group.newSuffix')}` : name);

// 和通知鈴鐺同一種：9px 圓點加 2px 外框
const NewDot = ({ className }: { className: string }) => (
  <span aria-hidden data-testid="group-new-dot" className={`box-content size-[9px] shrink-0 rounded-full border-2 border-solid border-bg bg-brand ${className}`} />
);

function PhotoWall({ items, newIds, urls }: { items: FeedCookItem[]; newIds: Set<string>; urls: Urls }) {
  let start = 0;
  return (
    <div className="-mx-4 flex flex-col gap-1">
      {wallRows(items.length).map((count) => {
        const row = items.slice(start, (start += count));
        return (
          <ul key={row[0]!.postId} className="m-0 grid list-none gap-1 p-0" style={{ gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))` }}>
            {row.map((item) => (
              <WallTile key={item.postId} item={item} wide={count === 1} isNew={newIds.has(item.postId)} urls={urls} />
            ))}
          </ul>
        );
      })}
    </div>
  );
}

function WallTile({ item, wide, isNew, urls }: { item: FeedCookItem; wide: boolean; isNew: boolean; urls: Urls }) {
  const prefetch = usePrefetchCookOnPress(item.postId);
  const name = useDishName(item.authorId, item.authorName, item.title);
  const path = item.photos[0]?.feed_path;
  const url = path ? urls?.[path] : undefined;
  return (
    <li className={wide ? 'aspect-[4/3]' : 'aspect-square'}>
      <Link
        data-press="none"
        to={`/cook/${item.postId}`}
        aria-label={linkName(name, isNew)}
        onClick={() => rememberPhotoHint(item.postId, { title: item.title, photos: item.photos })}
        {...prefetch}
        className="relative block size-full overflow-hidden bg-surface-2"
      >
        {url && <SeenImg src={url} alt="" className="size-full object-cover" />}
        <span className="absolute inset-x-0 bottom-0 bg-linear-to-t from-scrim to-transparent px-2 pt-6 pb-1.5">
          <span className="block truncate text-small font-bold text-white">{item.title}</span>
        </span>
        {isNew && <NewDot className="absolute top-2 right-2" />}
      </Link>
    </li>
  );
}

function WishRow({ item, isNew }: { item: FeedWishItem; isNew: boolean }) {
  const me = useSession()?.user.id;
  const source = useWishSourceRef(item.ancestor ? null : item.sourceCookId);
  // 從看得到的朋友紀錄收進來的寫「阿美的紅燒肉」（自己的紀錄寫「你的紅燒肉」）
  const label =
    item.origin?.kind === 'cook'
      ? t('feed.wish.titleFrom', { name: item.origin.authorId === me ? t('feed.wish.originYou') : item.origin.authorName, dish: item.title })
      : item.title;
  const thumbPath = source.data?.thumb_path;
  const signed = usePhotoUrls(thumbPath ? [thumbPath] : []);
  return (
    <li>
      <Link
        data-press="fill"
        to={`/post/${item.postId}`}
        aria-label={linkName(label, isNew)}
        className="flex h-14 items-center gap-3 px-4 text-ink no-underline"
      >
        <WishThumb link={item.ancestor?.thumbnail_url ?? null} photo={thumbPath ? (signed.data?.[thumbPath] ?? null) : null} />
        <span className="min-w-0 flex-1 truncate text-list">{label}</span>
        {isNew && <NewDot className="" />}
      </Link>
    </li>
  );
}

// 連結的縮圖或來源紀錄的代表照；都沒有（或載不到）是想做圖示
function WishThumb({ link, photo }: { link: string | null; photo: string | null }) {
  const [broken, setBroken] = useState(false);
  const src = link ?? photo;
  return (
    <span className="grid size-10 shrink-0 place-items-center overflow-hidden rounded-thumb bg-surface-2 text-ink-muted">
      {src && !broken ? (
        // 連結的縮圖來自外部網站，不送來源網址
        <SeenImg src={src} alt="" referrerPolicy={link ? 'no-referrer' : undefined} onError={() => setBroken(true)} className="size-full object-cover" />
      ) : (
        <Icon name="bulb" size={20} />
      )}
    </span>
  );
}
