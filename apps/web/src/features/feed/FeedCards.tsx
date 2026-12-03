import type { ReactNode } from 'react';
import { Link } from 'react-router';
import type { FeedCookItem, FeedItem, FeedWishItem } from '../../data/feed.ts';
import { useAvatar } from '../../data/hooks.ts';
import { t } from '../../i18n/index.ts';
import { Avatar } from '../me/Avatar.tsx';
import { CookBodySummary } from '../body/CookBody.tsx';
import { AncestorCard } from '../links/AncestorCard.tsx';
import { dayLabelFromTimestamp } from '../mine/model.ts';
import { PhotoSwiper } from '../shell/PhotoSwiper.tsx';

type Urls = Record<string, string> | undefined;

// 17 畫面 1 的動態卡片：依 kind 分開（之後的 member_joined 等在這裡多一種）。
// 反應列、留言、「想做」在 2-05、2-06 加。
export function FeedCard({ item, urls }: { item: FeedItem; urls: Urls }) {
  switch (item.kind) {
    case 'cook':
      return <CookCard item={item} urls={urls} />;
    case 'wish':
      return <WishCard item={item} />;
  }
}

function AuthorRow({ item, children }: { item: FeedItem; children: ReactNode }) {
  const avatar = useAvatar(item.authorId);
  return (
    <span className="flex items-center gap-2">
      <Avatar photo={avatar.data} name={item.authorName || '?'} size={30} />
      <span className="min-w-0 flex-1 truncate text-list">{children}</span>
      <span className="text-small text-ink-muted">{dayLabelFromTimestamp(item.publishedAt)}</span>
    </span>
  );
}

function CookCard({ item, urls }: { item: FeedCookItem; urls: Urls }) {
  return (
    <article>
      <Link to={`/cook/${item.postId}`} className="flex flex-col gap-2 text-ink no-underline">
        <AuthorRow item={item}><b>{item.authorName}</b></AuthorRow>
        <PhotoSwiper paths={item.photos.map((p) => p.feed_path)} urls={urls} />
        <span className="break-words">
          <b className="text-card-title">{item.title}</b>
          {item.subtitle && <span className="text-caption text-ink-muted">{`・${item.subtitle}`}</span>}
        </span>
        <CookBodySummary body={item.body} className="text-caption text-ink-muted" />
      </Link>
    </article>
  );
}

// 分享出去的想做：「阿傑 想做 薑母鴨」加祖先卡片
function WishCard({ item }: { item: FeedWishItem }) {
  return (
    <article className="flex flex-col gap-2">
      <AuthorRow item={item}>
        <b>{item.authorName}</b>{` ${t('feed.wish.verb')} `}<b>{item.title}</b>
      </AuthorRow>
      {item.ancestor && <AncestorCard ancestor={item.ancestor} />}
    </article>
  );
}
