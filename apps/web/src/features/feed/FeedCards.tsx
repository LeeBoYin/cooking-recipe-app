import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { inlineText } from '@zhusha/core';
import { Link } from 'react-router';
import { showsCookedHint } from '../../data/myCooked.ts';
import type { FeedCookItem, FeedItem, FeedWelcomeItem, FeedWishItem } from '../../data/feed.ts';
import { useSession } from '../../data/auth.ts';
import { CookError } from '../../data/cooks.ts';
import { dismissFriendSuggestion, hideWelcomePost } from '../../data/friends.ts';
import { useAvatar, useTextLimit } from '../../data/hooks.ts';
import { rememberPhotoHint } from '../../data/photoHints.ts';
import { usePrefetchCookOnPress } from '../../data/usePrefetchCookOnPress.ts';
import type { PreviewComment } from '../../data/social.ts';
import { track } from '../../data/track.ts';
import { setWishShared } from '../../data/wishes.ts';
import { t } from '../../i18n/index.ts';
import { useUnsavedEdits } from '../../pwa/unsaved.ts';
import { ConfirmDialog } from '../../ui/ConfirmDialog.tsx';
import { Button } from '../../ui/Button.tsx';
import { MultilineInput } from '../../ui/MultilineInput.tsx';
import { ListGroup, ListRow } from '../../ui/ListGroup.tsx';
import { Sheet } from '../../ui/Sheet.tsx';
import { Avatar } from '../me/Avatar.tsx';
import { PersonTap } from '../person/PersonTap.tsx';
import { SUGGESTIONS_KEY } from '../friends/queries.ts';
import { requestSent, useSendFriendRequest } from '../friends/useSendFriendRequest.ts';
import { Icon } from '../shell/Icon.tsx';
import { useToast } from '../shell/Toast.tsx';
import { CookBody, CookBodySummary } from '../body/CookBody.tsx';
import { AncestorCard } from '../links/AncestorCard.tsx';
import { SourceCookCard } from '../wish/SourceCookCard.tsx';
import { WishCompanionLines } from '../wish/WishCompanions.tsx';
import { FriendsCookedHint, MyCookedHint } from './MyCookedHint.tsx';
import { WishShareSheet } from '../wish/WishShareSheet.tsx';
import { WishSheet } from '../wish/WishSheet.tsx';
import { SeasonalCard } from '../seasonal/SeasonalCard.tsx';
import { RelativeTime } from '../../i18n/RelativeTime.tsx';
import { PhotoSwiper } from '../shell/PhotoSwiper.tsx';
import { FROM_FEED, feedPlaceKey } from '../../ui/photoPlace.ts';
import { CommentsSheet } from '../social/Comments.tsx';
import { useWishSourceRef, wishesQueryOptions } from '../wish/queries.ts';
import { ReactionBar, usePostSocial, type PostKind } from '../social/ReactionBar.tsx';
import { SocialSection } from '../social/SocialSection.tsx';
import type { FeedGroup } from './feedGroups.ts';
import { removeFromFeed } from './useFeed.ts';

type Urls = Record<string, string> | undefined;

// 17 畫面 1 的動態卡片：依 kind 分開（之後多一種動態就在這裡多一種）。
// 每張卡片底下是反應列與留言數（點了開留言面板）。
// inPage：單一動態頁（/post/:id）用同一張卡片，底下改成反應列與全部留言
export function FeedCard({ item, urls, inPage }: { item: FeedItem; urls: Urls; inPage?: boolean }) {
  switch (item.kind) {
    case 'cook':
      return <CookCard item={item} urls={urls} />;
    case 'wish':
      return <WishCard item={item} inPage={inPage} />;
    case 'member_joined':
      return <WelcomeCard item={item} inPage={inPage} />;
    case 'seasonal':
      return <SeasonalCard item={item} />;
  }
}

// 卡片底下的反應列與卡片上的留言（02 G〈卡片上的留言〉）；留言數與留言預覽點了都開留言面板
function CardSocial({ item, inPage, extra }: { item: FeedItem; inPage?: boolean; extra?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const social = usePostSocial(item.postId, !inPage);
  if (inPage) return <SocialSection postId={item.postId} postKind={item.kind as PostKind} postAuthorId={item.authorId} extra={extra} />;
  const preview = social.data?.previewComments ?? [];
  const total = social.data?.commentCount ?? 0;
  // 間距放在這裡：紀錄卡的 article 沒有 gap，反應列和留言仍要空 8px（17〈卡片上的留言〉）
  return (
    <div className="flex flex-col gap-2">
      <ReactionBar postId={item.postId} postKind={item.kind as PostKind} onOpenComments={() => setOpen(true)} extra={extra} inFeed />
      {preview.length > 0 && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="flex min-w-0 flex-col gap-0.5 border-0 bg-transparent p-0 text-left text-caption"
        >
          {preview.map((c) => (
            <PreviewLine key={c.id} comment={c} />
          ))}
          {total > preview.length && <span className="text-ink-muted">{t('social.previewAll', { n: total })}</span>}
        </button>
      )}
      {open && <CommentsSheet postId={item.postId} postKind={item.kind as PostKind} postAuthorId={item.authorId} onClose={() => setOpen(false)} />}
    </div>
  );
}

// 17〈卡片上的留言〉：一行；名字粗體 ink、內文 ink-muted，超過一行截掉
function PreviewLine({ comment }: { comment: PreviewComment }) {
  const name =
    comment.level === 'gone' ? t('social.someone') : comment.level === 'anonymous' ? t('social.reactorsAnonymous') : (comment.name ?? '');
  return (
    <span className="truncate text-ink-muted">
      <b className="text-ink">{name}</b>
      {'：'}
      {inlineText(comment.text).replace(/\s+/g, ' ')}
    </span>
  );
}

// 頭像列（17 畫面 1）：上面名字，下面「做的事・時間」（children 是做的事，放不下時截掉，時間一定完整）。
// 頭像和名字點了照 02 I〈朋友的頁面〉的規則打開
function AuthorRow({ item, children }: { item: FeedItem; children?: ReactNode }) {
  const avatar = useAvatar(item.authorId);
  const name = item.authorName;
  return (
    <span className="flex items-center gap-2">
      <PersonTap userId={item.authorId} name={name} label={name} className="flex shrink-0 rounded-full">
        <Avatar photo={avatar.data} name={name || '?'} size={36} />
      </PersonTap>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-list leading-tight">
          <PersonTap userId={item.authorId} name={name}>
            <b>{name}</b>
          </PersonTap>
        </span>
        <ActionLine at={item.publishedAt}>{children}</ActionLine>
      </span>
    </span>
  );
}

function ActionLine({ at, children }: { at: string; children: ReactNode }) {
  return (
    <span className="flex min-w-0 text-small text-ink-muted">
      <span className="truncate">{children}</span>
      <span className="shrink-0">・<RelativeTime value={at} /></span>
    </span>
  );
}

// 頭像列第二行做的事（02 G）：做了想做的菜、接著做了誰的（菜名點了到那一筆）、做了一道菜。
// 自己這筆的菜名在照片下面，這裡不重複
function CookHeadline({ item }: { item: FeedCookItem }) {
  const viewerId = useSession()?.user.id;
  const source = item.fromWishTitle ? null : item.continued;
  if (source) {
    const name = source.authorId === viewerId ? t('feed.wish.originYou') : source.authorName;
    return (
      <>
        {`${t('feed.cook.continued')} `}
        <Link to={`/cook/${source.cookId}`} className="text-ink no-underline">
          <b>{t('feed.wish.titleFrom', { name, dish: source.title })}</b>
        </Link>
      </>
    );
  }
  return t(item.fromWishTitle ? 'feed.cook.fromWish' : 'feed.cook.made');
}

// 頭像列上方的標示：淡灰底膠囊，品牌色圖示＋一句話
function CardMark({ icon, children }: { icon: 'megaphone' | 'sprout'; children: ReactNode }) {
  return (
    <span className="flex items-center gap-1.5 rounded-full bg-surface px-2.5 py-1">
      <span className="flex shrink-0 text-brand">
        <Icon name={icon} size={16} />
      </span>
      {children}
    </span>
  );
}

// 同一天的分享收成一張（02 G）的外框與頭像列。卡片本身不能按反應、留言，也沒有「選項」；
// 下面的照片牆與清單在 FeedGroupBody.tsx（children）
export function GroupCard({ group, children }: { group: FeedGroup; children: ReactNode }) {
  const what = t(group.type === 'cooks' ? 'feed.group.cooks' : 'feed.group.wishes', { n: group.items.length });
  const fresh = group.newIds.size;
  return (
    <article className="flex flex-col">
      <span className="mb-4 flex flex-col gap-2">
        {group.type === 'cooks' && group.items.some((i) => i.firstShare) && (
          <span className="flex text-small text-ink-muted">
            <CardMark icon="sprout">{t('feed.cook.firstShare')}</CardMark>
          </span>
        )}
        <AuthorRow item={{ ...group.items[0]!, publishedAt: group.publishedAt }}>
          {fresh > 0 ? `${what}・${t('feed.group.new', { n: fresh })}` : what}
        </AuthorRow>
      </span>
      {children}
    </article>
  );
}

function CookCard({ item, urls }: { item: FeedCookItem; urls: Urls }) {
  const prefetch = usePrefetchCookOnPress(item.postId);
  return (
    <article className="flex flex-col">
      {/* 頭像列和下面的內容空 16px，和細線到頭像、左右內距一樣 */}
      <span className="mb-4 flex flex-col gap-2">
        {(item.invitedMe || item.firstShare) && (
          <span className="flex flex-wrap items-center gap-2 text-small text-ink-muted">
            {item.invitedMe && <CardMark icon="megaphone">{t('feed.cook.invitedMe')}</CardMark>}
            {item.firstShare && <CardMark icon="sprout">{t('feed.cook.firstShare')}</CardMark>}
          </span>
        )}
        <AuthorRow item={item}>
          <CookHeadline item={item} />
        </AuthorRow>
      </span>
      <Link
        data-press="none"
        to={`/cook/${item.postId}`}
        state={FROM_FEED}
        onClick={() => rememberPhotoHint(item.postId, { title: item.title, photos: item.photos })}
        {...prefetch}
        className="flex flex-col gap-2 text-ink no-underline"
      >
        <PhotoSwiper placeKey={feedPlaceKey(item.postId)} photos={item.photos} urls={urls} />
        <span className="flex flex-col gap-1">
          <span className="break-words">
            <b className="text-card-title">{item.title}</b>
            {item.subtitle && <span className="text-caption text-ink-muted">{`・${item.subtitle}`}</span>}
          </span>
          <CookBodySummary body={item.body} className="text-caption" />
        </span>
      </Link>
      {/* 你也做過同一道菜：優先於想做（做過了就不用再想做）；接著做的關係標題已經寫了，不加（02 C）。
          點擊區 44px 高，負的外距讓看得到的空白小一點 */}
      {item.friendsCooked ? (
        <FriendsCookedHint cookId={item.postId} friends={item.friendsCooked} you={showsCookedHint(item.myCooked)} className="-my-1.5 h-11" />
      ) : (
        showsCookedHint(item.myCooked) && (
          <MyCookedHint cookId={item.postId} cooked={item.myCooked} text={t('feed.cook.alsoCooked')} className="-my-1.5 h-11" />
        )
      )}
      {!item.myCooked && item.myWish && item.myWish.relation !== 'from_this' && (
        <Link to="/wishes" className="-my-1.5 flex h-11 items-center gap-1.5 text-small text-ink-muted no-underline">
          <Icon name="bulb" size={16} className="shrink-0" />
          {t('feed.cook.alsoWish')}
        </Link>
      )}
      <CardSocial item={item} />
    </article>
  );
}

// 分享出去的想做：「阿傑 想做 薑母鴨」、動態的話、祖先卡片；做出來之後多一個「做出來了 →」連到那一筆紀錄
// （那一筆在動態上是一般的紀錄卡）。自己的想做動態有「選項」：編輯動態的話、不分享了
function WishCard({ item, inPage, noAuthor }: { item: FeedWishItem; inPage?: boolean; noAuthor?: boolean }) {
  const self = useSession()?.user.id === item.authorId;
  const [menu, setMenu] = useState(false);
  const [edit, setEdit] = useState(false);
  const [share, setShare] = useState(false);
  const queryClient = useQueryClient();
  // 現在有沒有分享要看本體：取消分享的想做，單一動態頁上卡片還在
  const mine = useQuery({ ...wishesQueryOptions, enabled: self && (menu || share) }).data?.find((w) => w.id === item.postId);
  // 來源是自己的紀錄時，也想做的人就是想做我做過的菜，不顯示「我也想做」
  const sourceCookId = item.ancestor ? null : item.sourceCookId;
  const sourceRef = useWishSourceRef(sourceCookId);
  const viewerId = useSession()?.user.id;
  const originName = item.origin ? (item.origin.authorId === viewerId ? t('feed.wish.originYou') : item.origin.authorName) : '';
  const hideAlso = self || sourceRef.data?.mine === true;
  return (
    <article className="flex flex-col gap-2">
      {noAuthor ? (
        <span className="flex items-baseline gap-2">
          <span className="min-w-0 flex-1 break-words">
            {item.origin?.kind === 'wish' && <span className="text-caption text-ink-muted">{`${t('feed.wish.alsoFrom', { name: originName })} `}</span>}
            <b className="text-card-title">
              {item.origin?.kind === 'cook' ? t('feed.wish.titleFrom', { name: originName, dish: item.title }) : item.title}
            </b>
          </span>
          <span className="shrink-0 text-small text-ink-muted"><RelativeTime value={item.publishedAt} /></span>
        </span>
      ) : (
      <span className="mb-2 flex items-center">
        <span className="min-w-0 flex-1">
          <AuthorRow item={item}>
            {item.origin?.kind === 'wish' ? (
              <>{`${t('feed.wish.alsoFrom', { name: originName })} `}<b className="text-list leading-none text-ink">{item.title}</b></>
            ) : (
              <>{`${t('feed.wish.verb')} `}<b className="text-list leading-none text-ink">{item.origin ? t('feed.wish.titleFrom', { name: originName, dish: item.title }) : item.title}</b></>
            )}
          </AuthorRow>
        </span>
        {self && (
          <button
            type="button"
            aria-label={t('feed.wish.more')}
            onClick={() => setMenu(true)}
            className="-my-0.5 grid size-10 shrink-0 place-items-center border-0 bg-transparent text-ink"
          >
            <Icon name="more" size={20} />
          </button>
        )}
      </span>
      )}
      {item.shareText && <CookBody body={item.shareText} className="text-body" />}
      {item.ancestor && <AncestorCard ancestor={item.ancestor} />}
      {sourceRef.data && <SourceCookCard cookRef={sourceRef.data} />}
      {item.cooked && (
        <Link to={`/cook/${item.cooked.cookId}`} className="self-start py-1 text-list font-bold text-ink no-underline">
          {t('feed.wish.cooked')}
        </Link>
      )}
      <WishCompanionLines wishId={item.postId} summary={item.companions} />
      <CardSocial item={item} inPage={inPage} extra={hideAlso ? undefined : <AlsoWishButton item={item} />} />
      {menu && (
        <WishMenuSheet
          wishId={item.postId}
          onEdit={() => setEdit(true)}
          onShare={mine && !mine.shared_to_feed ? () => setShare(true) : undefined}
          onClose={() => setMenu(false)}
        />
      )}
      {share && mine && (
        <WishShareSheet
          wish={mine}
          onClose={() => {
            setShare(false);
            // 分享時可能改了動態的話，卡片要重讀
            void queryClient.invalidateQueries({ queryKey: ['post-card'] });
          }}
        />
      )}
      {edit && <WishTextSheet wishId={item.postId} initial={item.shareText ?? ''} onClose={() => setEdit(false)} />}
    </article>
  );
}

// 朋友的頁面「想做」：和動態的想做卡片相同，沒有頭像列（17 畫面 11c）
export function PersonWishCard({ item }: { item: FeedWishItem }) {
  return <WishCard item={item} noAuthor />;
}

// 反應列最右邊的「我也想做」（17 畫面 1）：打開收進想做的面板，帶入菜名、網址（祖先）或來源紀錄，並記下是從這則來的；
// 自己已經有同一則時換成「已在想做」，點了到想做分頁。自己的想做動態不顯示
function AlsoWishButton({ item }: { item: FeedWishItem }) {
  const [open, setOpen] = useState(false);
  const className =
    'grid h-8 shrink-0 place-items-center rounded-full border border-solid border-brand bg-transparent px-3 text-small font-bold text-brand no-underline';
  // 已經有了：不再是強調的按鈕，只是一行 ink-muted 字（17 畫面 1）
  const mutedClassName = 'grid h-8 shrink-0 place-items-center px-1 text-small text-ink-muted no-underline';
  return (
    <span className="grid h-11 shrink-0 place-items-center">
      {item.companions.alreadyMine ? (
        <Link to="/wishes" className={mutedClassName}>{t('feed.wish.alreadyMine')}</Link>
      ) : (
        <button type="button" onClick={() => setOpen(true)} className={className}>{t('feed.wish.also')}</button>
      )}
      {open && (
        <WishSheet
          initial={{
            title: item.title,
            ancestor: item.ancestor ?? undefined,
            sourceCookId: item.ancestor ? undefined : (item.sourceCookId ?? undefined),
            sourceWishId: item.postId,
          }}
          onClose={() => setOpen(false)}
        />
      )}
    </span>
  );
}

function useWishFeedRefresh() {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: ['wishes'] });
    void queryClient.invalidateQueries({ queryKey: ['published-cooks'] });
    void queryClient.invalidateQueries({ queryKey: ['post-card'] });
  };
}

// onShare 有值＝這則現在沒有分享：只有「分享到動態」（要改字在分享面板裡改）
function WishMenuSheet({ wishId, onEdit, onShare, onClose }: { wishId: string; onEdit: () => void; onShare?: () => void; onClose: () => void }) {
  const toast = useToast();
  const refresh = useWishFeedRefresh();
  const unshare = useMutation({
    mutationFn: () => setWishShared(wishId, false),
    onSuccess: () => {
      toast(t('feed.wish.unshared'));
      refresh();
    },
    onError: () => toast(t('wish.error.generic')),
  });
  return (
    <Sheet label={t('feed.wish.more')} onClose={onClose} locked={unshare.isPending}>
      {(close) => (
        <ListGroup>
          {onShare ? (
            <ListRow icon="share" label={t('wish.shareAction')} onClick={() => { close(); onShare(); }} />
          ) : (
            <>
              <ListRow icon="edit" label={t('feed.wish.editText')} onClick={() => { if (unshare.isPending) return; close(); onEdit(); }} />
              <ListRow
                danger
                icon="close"
                label={t('feed.wish.unshare')}
                onClick={() => { if (!unshare.isPending) unshare.mutate(undefined, { onSuccess: close }); }}
              />
            </>
          )}
        </ListGroup>
      )}
    </Sheet>
  );
}

function WishTextSheet({ wishId, initial, onClose }: { wishId: string; initial: string; onClose: () => void }) {
  const toast = useToast();
  const refresh = useWishFeedRefresh();
  const max = useTextLimit('wish_share_text');
  const [text, setText] = useState(initial);
  useUnsavedEdits(text !== initial);
  const save = useMutation({
    mutationFn: () => setWishShared(wishId, true, text.trim()),
    onSuccess: () => {
      toast(t('wish.shareSheet.saved'));
      refresh();
    },
    onError: (e) => toast(e instanceof CookError && e.code === 'text_too_long' ? t('wish.error.tooLong') : t('wish.error.generic')),
  });
  return (
    <Sheet label={t('feed.wish.editTitle')} onClose={onClose} size="tall" locked={save.isPending}>
      {(close) => (
        <div className="flex flex-col gap-3">
          <h2 className="m-0 text-card-title font-bold">{t('feed.wish.editTitle')}</h2>
          <MultilineInput ariaLabel={t('wish.shareText.label')} value={text} maxLength={max} placeholder={t('wish.shareText.placeholder')} onChange={setText} />
          <Button disabled={save.isPending} onClick={() => save.mutate(undefined, { onSuccess: close })}>
            {save.isPending ? t('common.loading') : t('wish.shareSheet.save')}
          </Button>
        </div>
      )}
    </Sheet>
  );
}

// 歡迎新朋友（02 G）：「小明」下面「加入了，是阿美邀請的」。看的人還不是新朋友的好友時多一句「你也認識小明嗎？」和「加好友」；
// 新朋友自己看到名字寫「你」，可以從「選項」拿掉
function WelcomeCard({ item, inPage }: { item: FeedWelcomeItem; inPage?: boolean }) {
  const self = item.relation === 'self';
  const avatar = useAvatar(item.authorId);
  const [menu, setMenu] = useState(false);
  const [sent, setSent] = useState(item.relation === 'pending_sent');
  const send = useSendFriendRequest('welcome_card', item.authorName, (r) => {
    if (requestSent(r)) setSent(true);
  });
  const dismiss = useDismissWelcome(item);
  const showAdd = item.relation === 'none' || item.relation === 'pending_received' || item.relation === 'pending_sent';
  return (
    <article className="flex flex-col gap-2">
      <span className="mb-2 flex items-center gap-2">
        <PersonTap
          userId={item.authorId}
          name={item.authorName}
          already={sent ? 'sent' : undefined}
          onSent={() => setSent(true)}
          className="flex min-w-0 flex-1 items-center gap-2 text-ink"
        >
          <Avatar photo={avatar.data} name={item.authorName || '?'} size={36} />
          <span className="flex min-w-0 flex-1 flex-col text-left">
            <b className="truncate text-list leading-tight">{self ? t('feed.wish.originYou') : item.authorName}</b>
            <ActionLine at={item.publishedAt}>{t('feed.welcome.joined', { inviter: item.inviterName })}</ActionLine>
          </span>
        </PersonTap>
        {self && (
          <button
            type="button"
            aria-label={t('feed.welcome.more')}
            onClick={() => setMenu(true)}
            className="-my-0.5 grid size-10 shrink-0 place-items-center border-0 bg-transparent text-ink"
          >
            <Icon name="more" size={20} />
          </button>
        )}
      </span>
      {showAdd && (
        <div className="flex items-center gap-3">
          <span className="min-w-0 flex-1 text-caption text-ink-muted">{t('feed.welcome.know', { name: item.authorName })}</span>
          {item.relation === 'none' && !sent && (
            <Button
              variant="muted"
              aria-label={t('friends.suggestions.dismiss', { name: item.authorName })}
              disabled={dismiss.isPending}
              onClick={() => dismiss.mutate()}
            >
              {t('feed.welcome.dismiss')}
            </Button>
          )}
          {sent ? (
            <span className="text-caption text-ink-muted">{t('feed.welcome.sent')}</span>
          ) : (
            <Button variant="outline" disabled={send.isPending} onClick={() => send.mutate(item.authorId)}>
              {t('feed.welcome.add')}
            </Button>
          )}
        </div>
      )}
      <CardSocial item={item} inPage={inPage} />
      {menu && <HideWelcomeDialog postId={item.postId} onClose={() => setMenu(false)} />}
    </article>
  );
}

// 不認識（02 G）：和「可能認識的人」的「不認識」共用名單。這張卡片從動態拿掉；單一動態頁重讀後不再問
function useDismissWelcome(item: FeedWelcomeItem) {
  const toast = useToast();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => dismissFriendSuggestion(item.authorId),
    onSuccess: () => {
      track('friend.suggestion_dismissed');
      toast(t('feed.welcome.dismissed', { name: item.authorName }));
      removeFromFeed(queryClient, item.postId);
      void queryClient.invalidateQueries({ queryKey: ['post-card'] });
      void queryClient.invalidateQueries({ queryKey: SUGGESTIONS_KEY });
    },
    onError: () => toast(t('friends.actionFailed')),
  });
}

function HideWelcomeDialog({ postId, onClose }: { postId: string; onClose: () => void }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const hide = useMutation({
    mutationFn: () => hideWelcomePost(postId),
    onSuccess: () => {
      track('welcome.hidden');
      toast(t('feed.welcome.hidden'));
      void queryClient.invalidateQueries({ queryKey: ['published-cooks'] });
      void queryClient.invalidateQueries({ queryKey: ['post-card'] });
    },
    onError: () => toast(t('friends.actionFailed')),
  });
  return (
    <ConfirmDialog
      title={t('feed.welcome.hideTitle')}
      body={t('feed.welcome.hideWarn')}
      cancelLabel={t('common.cancel')}
      confirmLabel={t('feed.welcome.hide')}
      busy={hide.isPending}
      onConfirm={(close) => hide.mutate(undefined, { onSuccess: close })}
      onClose={onClose}
    />
  );
}
