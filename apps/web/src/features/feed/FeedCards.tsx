import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import type { FeedCookItem, FeedItem, FeedWelcomeItem, FeedWishItem } from '../../data/feed.ts';
import { hideWelcomePost } from '../../data/friends.ts';
import { useAvatar } from '../../data/hooks.ts';
import { track } from '../../data/track.ts';
import { t } from '../../i18n/index.ts';
import { Button } from '../../ui/Button.tsx';
import { Sheet } from '../../ui/Sheet.tsx';
import { Avatar } from '../me/Avatar.tsx';
import { PersonCard } from '../friends/PersonCard.tsx';
import { requestSent, useSendFriendRequest } from '../friends/useSendFriendRequest.ts';
import { Icon } from '../shell/Icon.tsx';
import { useToast } from '../shell/Toast.tsx';
import { CookBody, CookBodySummary } from '../body/CookBody.tsx';
import { AncestorCard } from '../links/AncestorCard.tsx';
import { dayLabelFromTimestamp } from '../mine/model.ts';
import { PhotoSwiper } from '../shell/PhotoSwiper.tsx';

type Urls = Record<string, string> | undefined;

// 17 畫面 1 的動態卡片：依 kind 分開（之後多一種動態就在這裡多一種）。
// 反應列、留言、「想做」在 2-05、2-06 加。
export function FeedCard({ item, urls }: { item: FeedItem; urls: Urls }) {
  switch (item.kind) {
    case 'cook':
      return <CookCard item={item} urls={urls} />;
    case 'wish':
      return <WishCard item={item} />;
    case 'member_joined':
      return <WelcomeCard item={item} />;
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

// 分享出去的想做：「阿傑 想做 薑母鴨」、動態的話、祖先卡片；做出來之後接上那一筆紀錄「做出來了：薑母鴨」
function WishCard({ item }: { item: FeedWishItem }) {
  return (
    <article className="flex flex-col gap-2">
      <AuthorRow item={item}>
        <b>{item.authorName}</b>{` ${t('feed.wish.verb')} `}<b>{item.title}</b>
      </AuthorRow>
      {item.shareText && <CookBody body={item.shareText} className="text-body" />}
      {item.ancestor && <AncestorCard ancestor={item.ancestor} />}
      {item.cooked && (
        <Link to={`/cook/${item.cooked.cookId}`} className="text-caption text-ink no-underline">
          <b>{t('feed.wish.cooked', { dish: item.cooked.title })}</b>
        </Link>
      )}
    </article>
  );
}

// 歡迎新朋友（02 G）：「小明加入了，是阿美邀請的」。看的人還不是新朋友的好友時多一句「你也認識小明嗎？」和「加好友」；
// 新朋友自己看到「你加入了…」，可以從「⋯」拿掉
function WelcomeCard({ item }: { item: FeedWelcomeItem }) {
  const self = item.relation === 'self';
  const avatar = useAvatar(item.authorId);
  const [card, setCard] = useState(false);
  const [menu, setMenu] = useState(false);
  const [sent, setSent] = useState(item.relation === 'pending_sent');
  const send = useSendFriendRequest('welcome_card', item.authorName, (r) => {
    if (requestSent(r)) setSent(true);
  });
  const showAdd = item.relation === 'none' || item.relation === 'pending_received' || item.relation === 'pending_sent';
  const text = self
    ? t('feed.welcome.self', { inviter: item.inviterName })
    : t('feed.welcome.other', { name: item.authorName, inviter: item.inviterName });
  return (
    <article className="flex flex-col gap-2 rounded-card bg-surface p-3">
      <span className="flex items-center gap-2">
        <button
          type="button"
          disabled={self}
          onClick={() => setCard(true)}
          className="flex min-w-0 flex-1 items-center gap-2 border-0 bg-transparent p-0 text-left text-ink"
        >
          <Avatar photo={avatar.data} name={item.authorName || '?'} size={30} />
          <span className="min-w-0 flex-1 text-list">{text}</span>
        </button>
        <span className="text-small text-ink-muted">{dayLabelFromTimestamp(item.publishedAt)}</span>
        {self && (
          <button
            type="button"
            aria-label={t('feed.welcome.more')}
            onClick={() => setMenu(true)}
            className="grid size-10 shrink-0 place-items-center border-0 bg-transparent text-ink"
          >
            <Icon name="more" size={20} />
          </button>
        )}
      </span>
      {showAdd && (
        <div className="flex items-center gap-3">
          <span className="min-w-0 flex-1 text-caption text-ink-muted">{t('feed.welcome.know', { name: item.authorName })}</span>
          {sent ? (
            <span className="text-caption text-ink-muted">{t('feed.welcome.sent')}</span>
          ) : (
            <Button variant="outline" disabled={send.isPending} onClick={() => send.mutate(item.authorId)}>
              {t('feed.welcome.add')}
            </Button>
          )}
        </div>
      )}
      {card && !self && (
        <PersonCard userId={item.authorId} name={item.authorName} already={sent ? 'sent' : undefined} via="person" onSent={() => setSent(true)} onClose={() => setCard(false)} />
      )}
      {menu && <HideWelcomeSheet postId={item.postId} onClose={() => setMenu(false)} />}
    </article>
  );
}

function HideWelcomeSheet({ postId, onClose }: { postId: string; onClose: () => void }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const hide = useMutation({
    mutationFn: () => hideWelcomePost(postId),
    onSuccess: () => {
      track('welcome.hidden');
      toast(t('feed.welcome.hidden'));
      void queryClient.invalidateQueries({ queryKey: ['published-cooks'] });
    },
    onError: () => toast(t('friends.actionFailed')),
  });
  return (
    <Sheet label={t('feed.welcome.hideTitle')} onClose={onClose} locked={hide.isPending}>
      {(close) => (
        <div className="flex flex-col gap-3">
          <h2 className="m-0 text-card-title font-bold">{t('feed.welcome.hideTitle')}</h2>
          <p className="m-0 text-caption text-ink-muted">{t('feed.welcome.hideWarn')}</p>
          <div className="flex gap-3">
            <Button variant="secondary" className="flex-1" disabled={hide.isPending} onClick={close}>{t('common.cancel')}</Button>
            <Button
              variant="secondary"
              className="flex-[2] !text-error"
              disabled={hide.isPending}
              onClick={() => hide.mutate(undefined, { onSuccess: close })}
            >
              {t('feed.welcome.hide')}
            </Button>
          </div>
        </div>
      )}
    </Sheet>
  );
}
