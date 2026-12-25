import { skipToken, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useLayoutEffect, useRef, useState } from 'react';
import { newId } from '@zhusha/core';
import { getIdentityName } from '../../data/account.ts';
import { useSession } from '../../data/auth.ts';
import { useAvatar, useTextLimit } from '../../data/hooks.ts';
import {
  SocialError,
  addComment,
  deleteComment,
  listComments,
  loadCommentHearts,
  toggleCommentHeart,
  updateComment,
  type CommentHeart,
  type CommentRow,
} from '../../data/social.ts';
import { track } from '../../data/track.ts';
import { t } from '../../i18n/index.ts';
import { useUnsavedEdits } from '../../pwa/unsaved.ts';
import { ConfirmDialog } from '../../ui/ConfirmDialog.tsx';
import { InputDialog } from '../../ui/InputDialog.tsx';
import { IconButton } from '../../ui/IconButton.tsx';
import { MultilineInput } from '../../ui/MultilineInput.tsx';
import { Sheet } from '../../ui/Sheet.tsx';
import { Avatar } from '../me/Avatar.tsx';
import { PersonTap } from '../person/PersonTap.tsx';
import { CookBody } from '../body/CookBody.tsx';
import { RelativeTime } from '../../i18n/RelativeTime.tsx';
import { useToast } from '../shell/Toast.tsx';
import { type PostKind } from './ReactionBar.tsx';
import { pendingKey, pendingTime, withPending, type PendingComment } from './pendingComments.ts';
import { socialKey } from './socialQueries.ts';
import { CommentReactorsSheet } from './ReactorsSheet.tsx';
import { Icon } from '../shell/Icon.tsx';
import { floatBurst } from '../../ui/floatBurst.ts';
import { vibrate } from '../../ui/vibrate.ts';

const commentsKey = (postId: string) => ['comments', postId] as const;
const heartsKey = (postId: string) => ['comment-hearts', postId] as const;

export function useComments(postId: string) {
  return useQuery({ queryKey: commentsKey(postId), queryFn: () => listComments(postId) });
}

// 還沒存好的留言；只存在記憶體，沒有要讀的來源
function usePending(postId: string, me: string | undefined): PendingComment[] {
  const q = useQuery<PendingComment[]>({ queryKey: pendingKey(postId), queryFn: skipToken, initialData: [], gcTime: Infinity });
  // 只放自己的：同一支手機換帳號時，不會看到前一個人沒送出的
  return (q.data ?? []).filter((r) => r.userId === me);
}

// 這則留言在哪一串：回覆只有一層，回覆別人的回覆也是接在同一則上層留言底下
const threadIdOf = (r: CommentRow) => r.parentId ?? r.id;

interface Thread {
  // 上層留言；已刪除（讀不到）時是 null，畫面顯示「這則留言已刪除」
  parentId: string;
  parent: CommentRow | null;
  replies: CommentRow[];
}

// 留言串：上層依時間排，回覆跟在上層下面。上層讀不到但還有回覆（已刪除）時留一個空位
export function buildThreads(rows: CommentRow[]): Thread[] {
  const tops = rows.filter((r) => r.parentId === null);
  const topIds = new Set(tops.map((r) => r.id));
  const threads: Thread[] = tops.map((r) => ({ parentId: r.id, parent: r, replies: [] }));
  const byId = new Map(threads.map((th) => [th.parentId, th]));
  for (const r of rows) {
    if (r.parentId === null) continue;
    let th = byId.get(r.parentId);
    if (!th && !topIds.has(r.parentId)) {
      th = { parentId: r.parentId, parent: null, replies: [] };
      byId.set(r.parentId, th);
      threads.push(th);
    }
    th?.replies.push(r);
  }
  // 已刪除的上層沒有自己的時間，依第一則回覆排進去
  const when = (th: Thread) => th.parent?.createdAt ?? th.replies[0]?.createdAt ?? '';
  return threads.sort((a, b) => (when(a) < when(b) ? -1 : when(a) > when(b) ? 1 : 0));
}

function CommenterName({ userId }: { userId: string | null }) {
  const name = useQuery({ queryKey: ['identity-name', userId], queryFn: () => getIdentityName(userId as string), enabled: !!userId });
  return <>{userId ? (name.data ?? '') : t('social.someone')}</>;
}

// 17〈留言的愛心〉：時間右邊「· ♥ by 阿美」，只有愛心是 brand；名字太長時截掉
function HostHeart({ userId }: { userId: string }) {
  const name = useQuery({ queryKey: ['identity-name', userId], queryFn: () => getIdentityName(userId) });
  if (name.data === undefined) return null;
  const shown = name.data ?? t('social.reactorsAnonymous');
  return (
    <span role="img" aria-label={t('social.heartedBy', { name: shown })} className="flex min-w-20 shrink-[100] items-center gap-1 text-small text-ink-muted">
      <span className="shrink-0">·</span>
      <Icon name="heartFilled" size={12} className="shrink-0 text-brand" />
      <span className="truncate">by {shown}</span>
    </span>
  );
}

function CommentItem({
  row,
  canDelete,
  onReply,
  onEdit,
  onDelete,
  nested,
  heart,
  heartedBy,
  onHeart,
  onOpenHearters,
}: {
  row: CommentRow;
  canDelete: boolean;
  onReply?: () => void;
  // 只有留言的人本人有
  onEdit?: () => void;
  onDelete: () => void;
  nested?: boolean;
  heart: CommentHeart;
  // 主人按了愛心時，主人的 ID
  heartedBy: string | null;
  onHeart: () => void;
  onOpenHearters: () => void;
}) {
  const avatar = useAvatar(row.userId ?? undefined);
  const name = useQuery({ queryKey: ['identity-name', row.userId], queryFn: () => getIdentityName(row.userId as string), enabled: !!row.userId });
  return (
    <div className={`flex gap-2 ${nested ? 'ml-9' : ''}`}>
      {/* 看不到身分（讀不到名字）的人不能點 */}
      <PersonTap userId={name.data ? row.userId : null} name={name.data ?? ''} label={name.data ?? undefined} className="flex shrink-0 self-start rounded-full">
        <Avatar photo={avatar.data} name={name.data || '?'} size={nested ? 24 : 30} />
      </PersonTap>
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="flex items-baseline gap-2">
          {/* 有「♥ by」時先截「♥ by」的名字；留言者的名字最多占一半多一點 */}
          <PersonTap userId={name.data ? row.userId : null} name={name.data ?? ''} className={`flex min-w-0 ${heartedBy ? 'max-w-[55%] shrink-0' : ''}`}>
            <b className="truncate text-caption">
              <CommenterName userId={row.userId} />
            </b>
          </PersonTap>
          <span className="shrink-0 text-small text-ink-muted"><RelativeTime value={row.createdAt} /></span>
          {heartedBy && <HostHeart userId={heartedBy} />}
        </span>
        <CookBody body={row.text} className="text-caption" />
        {/* 按鈕高 44px，用負的外距收成看起來的間距（17〈留言的間距〉） */}
        <span className="-mt-2 -mb-3.5 flex gap-1">
          <HeartButton heart={heart} onHeart={onHeart} onOpenHearters={onOpenHearters} />
          {onReply && (
            <button type="button" onClick={onReply} className="relative z-10 min-h-11 border-0 bg-transparent pr-3 text-small text-ink-muted">
              {t('social.reply')}
            </button>
          )}
          {onEdit && (
            <button type="button" onClick={onEdit} className="relative z-10 min-h-11 border-0 bg-transparent pr-3 text-small text-ink-muted">
              {t('social.edit')}
            </button>
          )}
          {canDelete && (
            <button type="button" onClick={onDelete} className="relative z-10 min-h-11 border-0 bg-transparent pr-3 text-small text-ink-muted">
              {t('social.delete')}
            </button>
          )}
        </span>
      </div>
    </div>
  );
}

// 還沒存好的留言（17〈留言的送出〉）：送出中淡一點、沒有操作；沒送出的標出來，可以再試一次或刪除
function PendingCommentItem({ row, nested, onRetry, onDiscard }: { row: PendingComment; nested?: boolean; onRetry: () => void; onDiscard: () => void }) {
  const avatar = useAvatar(row.userId ?? undefined);
  const name = useQuery({ queryKey: ['identity-name', row.userId], queryFn: () => getIdentityName(row.userId as string), enabled: !!row.userId });
  return (
    <div className={`flex gap-2 ${nested ? 'ml-9' : ''}`} aria-busy={!row.failed}>
      <span className={`shrink-0 self-start ${row.failed ? '' : 'opacity-60'}`}>
        <Avatar photo={avatar.data} name={name.data || '?'} size={nested ? 24 : 30} />
      </span>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className={row.failed ? '' : 'opacity-60'}>
          <span className="flex items-baseline gap-2">
            <b className="truncate text-caption">{name.data ?? ''}</b>
            <span className="shrink-0 text-small text-ink-muted"><RelativeTime value={row.createdAt} /></span>
          </span>
          <CookBody body={row.text} className="text-caption" />
        </div>
        {row.failed && (
          <span className="-mt-2 -mb-3.5 flex items-center gap-3 text-small">
            <span className="text-error">{t('social.notSent')}</span>
            <button type="button" onClick={onRetry} className="relative z-10 inline-flex min-h-11 items-center gap-1 border-0 bg-transparent p-0 text-small font-bold text-ink">
              <Icon name="retry" size={14} />
              {t('social.commentRetry')}
            </button>
            <button type="button" onClick={onDiscard} className="relative z-10 min-h-11 border-0 bg-transparent p-0 text-small text-ink-muted">
              {t('social.delete')}
            </button>
          </span>
        )}
      </div>
    </div>
  );
}

// 17〈留言的愛心〉：操作列最左邊一顆 16px 愛心（點擊範圍 44px），沒按是空心、按了是 brand 的實心；
// 有人按時右邊是人數，點人數打開誰按了。動畫只在自己點的時候放
function HeartButton({ heart, onHeart, onOpenHearters }: { heart: CommentHeart; onHeart: () => void; onOpenHearters: () => void }) {
  const [tapped, setTapped] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-pressed={heart.mine}
        aria-label={t(heart.mine ? 'social.unheart' : 'social.heart')}
        onClick={(e) => {
          setTapped(true);
          if (!heart.mine) {
            floatBurst(e.currentTarget.querySelector('svg') ?? e.currentTarget, '♥', 'var(--color-brand)');
          }
          onHeart();
        }}
        // -ml-3.5：點擊範圍往左突出，愛心的左緣才會對齊內文
        className={`relative z-10 -ml-3.5 grid size-11 shrink-0 place-items-center border-0 bg-transparent p-0 ${heart.mine ? 'text-brand' : 'text-ink-muted'}`}
      >
        <span className={`relative grid ${tapped && heart.mine ? 'heart-beat' : ''}`}>
          <Icon name={heart.mine ? 'heartFilled' : 'heart'} size={16} />
          {/* 取消時實心蓋在空心上面淡出 */}
          {tapped && !heart.mine && <Icon name="heartFilled" size={16} className="heart-fade absolute inset-0 text-brand" />}
        </span>
      </button>
      {heart.count > 0 && (
        <button
          type="button"
          aria-label={t('social.heartCount', { n: heart.count })}
          onClick={onOpenHearters}
          className={`relative z-10 -ml-3 min-h-11 min-w-6 border-0 bg-transparent p-0 pr-3 text-left text-small ${heart.mine ? 'text-ink' : 'text-ink-muted'}`}
        >
          {heart.count}
        </button>
      )}
    </>
  );
}

// 留言與回覆（02 J）：回覆只有一層。留言的人可以刪自己的，動態的作者可以刪底下任何人的。
// 輸入用共用的多行輸入框（可以列點與貼連結），顯示照內文格式。
// 留言輸入列的狀態：列表的「回覆」要設定回覆對象，所以和列表分開放，由外面（頁面或抽屜）持有
// survivesSamePage：頁面上的輸入列，同一頁又從推播打開時還在；面板裡的會跟著面板關掉
function useComposer(postId: string, postKind: PostKind, { survivesSamePage }: { survivesSamePage: boolean }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const me = useSession()?.user.id ?? null;
  const max = useTextLimit('comment');
  const [text, setText] = useState('');
  useUnsavedEdits(text.trim() !== '', { survivesSamePage });
  const [replyTo, setReplyTo] = useState<CommentRow | null>(null);
  const replyName = useQuery({
    queryKey: ['identity-name', replyTo?.userId ?? null],
    queryFn: () => getIdentityName(replyTo?.userId as string),
    enabled: !!replyTo?.userId,
  });
  const target = postKind === 'member_joined' ? 'welcome' : postKind;
  const setPending = (fn: (rows: PendingComment[]) => PendingComment[]) =>
    queryClient.setQueryData<PendingComment[]>(pendingKey(postId), (rows) => fn(rows ?? []));
  const dropPending = (id: string) => setPending((rows) => rows.filter((r) => r.id !== id));
  // 重試用同一個 id：其實已經存好、只是回應沒收到時，伺服器直接回那一則，不會變成兩則。
  // scope：連續送出的依序存，順序才不會亂；networkMode：斷線時馬上算沒送出，不默默等到有網路
  const post = useMutation({
    scope: { id: `comment-${postId}` },
    networkMode: 'always',
    mutationFn: (row: PendingComment) => addComment({ id: row.id, postId, text: row.text, parentId: row.parentId }),
    onMutate: (row) => {
      vibrate(10);
      setPending((rows) => [...rows.filter((r) => r.id !== row.id), { ...row, failed: false }]);
    },
    onSuccess: async (_data, row) => {
      track('social.comment', { target, reply: row.parentId !== null });
      // 先接進列表再重讀，中間不會消失一下
      await queryClient.cancelQueries({ queryKey: commentsKey(postId) });
      queryClient.setQueryData<CommentRow[]>(commentsKey(postId), (rows) => rows && withPending(rows, [row]));
      dropPending(row.id);
      refreshComments(queryClient, postId);
    },
    onError: (e, row) => {
      setPending((rows) => rows.map((r) => (r.id === row.id ? { ...r, failed: true } : r)));
      if (e instanceof SocialError && e.code === 'post_not_found') toast(t('social.commentGone'));
      else if (e instanceof SocialError && e.code === 'text_too_long') toast(t('social.commentTooLong', { over: Math.max(1, row.text.length - max) }));
      else toast(t('social.commentFailed'));
      refreshComments(queryClient, postId);
    },
  });
  const send = () => {
    const rows = withPending(
      queryClient.getQueryData<CommentRow[]>(commentsKey(postId)) ?? [],
      queryClient.getQueryData<PendingComment[]>(pendingKey(postId)) ?? [],
    );
    post.mutate({ id: newId(), userId: me, parentId: replyTo ? threadIdOf(replyTo) : null, text: text.trim(), createdAt: pendingTime(rows, new Date()), failed: false });
    setText('');
    setReplyTo(null);
  };
  return { text, setText, replyTo, setReplyTo, replyName, max, send, retry: (row: PendingComment) => post.mutate(row), discard: dropPending };
}
type Composer = ReturnType<typeof useComposer>;

function refreshComments(queryClient: QueryClient, postId: string) {
  void queryClient.invalidateQueries({ queryKey: commentsKey(postId) });
  void queryClient.invalidateQueries({ queryKey: socialKey(postId) });
  void queryClient.invalidateQueries({ queryKey: heartsKey(postId) });
}

// 找最近一層會捲動的祖先（抽屜的內容區），找不到就是整個網頁
function scrollParent(el: HTMLElement): HTMLElement | null {
  for (let n = el.parentElement; n; n = n.parentElement) {
    const oy = getComputedStyle(n).overflowY;
    if ((oy === 'auto' || oy === 'scroll') && n.scrollHeight > n.clientHeight) return n;
  }
  return null;
}

// focusOnMount：回覆時輸入列才長出來。先把它捲到可見範圍的上方，再聚焦：
// 輸入框一開始就在鍵盤上方，iPhone 不會為了顯示它把整頁往上平移；聚焦要在點「回覆」的同一次點擊裡做，iPhone 才會出鍵盤。
function CommentComposer({ c, focusOnMount = false }: { c: Composer; focusOnMount?: boolean }) {
  const { text, setText, replyTo, setReplyTo, replyName, max, send } = c;
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!focusOnMount || !el) return;
    const scroller = scrollParent(el);
    const rect = el.getBoundingClientRect();
    if (scroller) {
      const top = scroller.getBoundingClientRect().top;
      scroller.scrollTop += rect.top - top - scroller.clientHeight * 0.25;
    } else {
      window.scrollBy(0, rect.top - window.innerHeight * 0.25);
    }
    el.querySelector('textarea')?.focus({ preventScroll: true });
  }, [focusOnMount]);
  return (
    <div ref={box} className="flex flex-col gap-2">
      {/* ✕ 高 44px，用負的外距收起來；它疊在輸入框上緣仍點得到 */}
      {replyTo && (
        <span className="-mt-1 -mb-[7px] flex items-center gap-2 text-small text-ink-muted">
          <span className="min-w-0 flex-1 truncate">{t('social.replyingTo', { name: replyTo.userId ? (replyName.data ?? '') : t('social.someone') })}</span>
          <span className="relative z-10 -my-2 flex">
            <IconButton icon="close" label={t('social.replyCancel')} size={18} onClick={() => setReplyTo(null)} />
          </span>
        </span>
      )}
      <MultilineInput
        value={text}
        onChange={setText}
        maxLength={max}
        placeholder={t('social.commentPlaceholder')}
        minHeight={48}
        trailing={<IconButton icon="send" filled small label={t('social.commentSend')} disabled={text.trim() === ''} onClick={send} />}
      />
    </div>
  );
}

// 頁面上：留言列表，輸入列在列表裡（最後面，或回覆的那則留言下面）
export function CommentsSection({ postId, postKind, postAuthorId }: { postId: string; postKind: PostKind; postAuthorId: string }) {
  const c = useComposer(postId, postKind, { survivesSamePage: true });
  return <CommentsList postId={postId} postKind={postKind} postAuthorId={postAuthorId} composer={c} />;
}

function CommentsList({ postId, postKind, postAuthorId, composer }: { postId: string; postKind: PostKind; postAuthorId: string; composer: Composer }) {
  const me = useSession()?.user.id;
  const comments = useComments(postId);
  const toast = useToast();
  const queryClient = useQueryClient();
  const [deleting, setDeleting] = useState<CommentRow | null>(null);
  const [editing, setEditing] = useState<CommentRow | null>(null);
  const [hearters, setHearters] = useState<string | null>(null);
  const hearts = useQuery({ queryKey: heartsKey(postId), queryFn: () => loadCommentHearts(postId) });
  const target = postKind === 'member_joined' ? 'welcome' : postKind;

  const refresh = () => refreshComments(queryClient, postId);

  // 按或取消愛心：畫面先變，失敗再改回來
  // 「♥ by」寫誰（02 J）：第一層留言是動態的作者，回覆是第一層留言的人
  const hostOf = (r: CommentRow) => (r.parentId === null ? postAuthorId : (comments.data?.find((x) => x.id === r.parentId)?.userId ?? null));
  const heart = useMutation({
    mutationFn: (row: CommentRow) => toggleCommentHeart(row.id),
    onMutate: async (row) => {
      vibrate(10);
      await queryClient.cancelQueries({ queryKey: heartsKey(postId) });
      const prev = queryClient.getQueryData<Record<string, CommentHeart>>(heartsKey(postId));
      const cur = prev?.[row.id] ?? { count: 0, mine: false, byHost: false };
      // 自己就是主人時，「♥ by」跟著馬上出現或消失
      const byHost = me === hostOf(row) && postKind === 'cook' && row.userId !== me ? !cur.mine : cur.byHost;
      queryClient.setQueryData<Record<string, CommentHeart>>(heartsKey(postId), {
        ...prev,
        [row.id]: { count: cur.count + (cur.mine ? -1 : 1), mine: !cur.mine, byHost },
      });
      return { prev };
    },
    onSuccess: (added, row) => track('social.comment_reaction', { target, added, reply: row.parentId !== null }),
    onError: (e, _row, ctx) => {
      queryClient.setQueryData(heartsKey(postId), ctx?.prev);
      toast(t(e instanceof SocialError && e.code === 'comment_not_found' ? 'social.commentGone' : 'social.heartFailed'));
    },
    onSettled: refresh,
  });
  const heartOf = (r: CommentRow) => hearts.data?.[r.id] ?? { count: 0, mine: false, byHost: false };
  const heartedByOf = (r: CommentRow) => (heartOf(r).byHost ? hostOf(r) : null);
  const openHearters = (r: CommentRow) => {
    setHearters(r.id);
    track('social.reactors_opened', { target, of: 'comment' });
  };

  const pending = usePending(postId, me);
  const threads = buildThreads(withPending(comments.data ?? [], pending));
  const savedIds = new Set(comments.data?.map((r) => r.id));
  const pendingOf = (r: CommentRow) => (savedIds.has(r.id) ? undefined : pending.find((p) => p.id === r.id));
  const pendingItem = (p: PendingComment, nested = false) => (
    <PendingCommentItem key={p.id} row={p} nested={nested} onRetry={() => composer.retry(p)} onDiscard={() => composer.discard(p.id)} />
  );
  const canDelete = (r: CommentRow) => r.userId === me || postAuthorId === me;
  // 回覆時輸入列在那一串的最後面，新的回覆就接在它上面；找不到那一串（剛好被刪了）就退回最後面
  const replyHere = (th: Thread) => !!composer.replyTo && th.parent?.id === threadIdOf(composer.replyTo);
  // 上層留言與最新一則回覆可以按「回覆」：新的回覆一定排在最後，從中間那幾則回覆會看不出在回誰
  const latestReplyId = (th: Thread) => (th.parent ? th.replies.filter((r) => !pendingOf(r)).at(-1)?.id : undefined);
  const replyShown = threads.some(replyHere);

  return (
    <div className="flex flex-col gap-5">
      {comments.isError ? (
        <p role="alert" className="m-0 text-caption text-error">{t('feed.loadError')}</p>
      ) : comments.data && threads.length === 0 ? (
        <p className="m-0 text-caption text-ink-muted">{t('social.commentsEmpty')}</p>
      ) : (
        threads.map((th) => (
          <div key={th.parentId} className="flex flex-col gap-3">
            {th.parent && pendingOf(th.parent) ? (
              pendingItem(pendingOf(th.parent)!)
            ) : th.parent ? (
              <CommentItem
                row={th.parent}
                canDelete={canDelete(th.parent)}
                onReply={() => th.parent && composer.setReplyTo(th.parent)}
                onEdit={th.parent.userId === me ? () => setEditing(th.parent) : undefined}
                onDelete={() => setDeleting(th.parent)}
                heart={heartOf(th.parent)}
                heartedBy={heartedByOf(th.parent)}
                onHeart={() => th.parent && heart.mutate(th.parent)}
                onOpenHearters={() => th.parent && openHearters(th.parent)}
              />
            ) : (
              <p className="m-0 text-caption text-ink-muted">{t('social.deleted')}</p>
            )}
            {th.replies.map((r) => pendingOf(r) ? pendingItem(pendingOf(r)!, true) : (
              <CommentItem
                key={r.id}
                row={r}
                nested
                canDelete={canDelete(r)}
                onReply={r.id === latestReplyId(th) ? () => composer.setReplyTo(r) : undefined}
                onEdit={r.userId === me ? () => setEditing(r) : undefined}
                onDelete={() => setDeleting(r)}
                heart={heartOf(r)}
                heartedBy={heartedByOf(r)}
                onHeart={() => heart.mutate(r)}
                onOpenHearters={() => openHearters(r)}
              />
            ))}
            {replyHere(th) && (
              // key：在同一串換一則回覆時重新長出來，才會再捲動與聚焦
              <div key={composer.replyTo?.id} className="ml-9">
                <CommentComposer c={composer} focusOnMount />
              </div>
            )}
          </div>
        ))
      )}
      {!replyShown && <CommentComposer c={composer} />}
      {/* 回覆時多留一段空白，輸入列才捲得到可見範圍的上方 */}
      {replyShown && <div aria-hidden className="h-[45dvh] flex-none" />}
      {hearters && (
        <CommentReactorsSheet commentId={hearters} count={hearts.data?.[hearters]?.count ?? 0} onClose={() => setHearters(null)} />
      )}
      {editing && <EditCommentDialog postId={postId} row={editing} onClose={() => setEditing(null)} />}
      {/* discard：存好了但回應沒收到的那一則，刪掉後不能又以「沒送出」冒出來 */}
      {deleting && <DeleteCommentDialog row={deleting} onDone={() => { composer.discard(deleting.id); refresh(); }} onClose={() => setDeleting(null)} byAuthor={deleting.userId !== me} />}
    </div>
  );
}

// 編輯自己的留言或回覆：輸入對話框（多行）、預填原文，存好就關。
// 留言常在動態卡片的底部面板裡，用對話框才不會疊兩層面板。失敗留在對話框裡，內容不會丟
function EditCommentDialog({ postId, row, onClose }: { postId: string; row: CommentRow; onClose: () => void }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const max = useTextLimit('comment');
  const save = useMutation({
    mutationFn: (text: string) => updateComment(row.id, text.trim()),
    onSuccess: (saved) => {
      // 先換掉列表上的字再重讀，中間不會跳回舊的
      queryClient.setQueryData<CommentRow[]>(commentsKey(postId), (rows) => rows?.map((r) => (r.id === row.id ? { ...r, text: saved } : r)));
      refreshComments(queryClient, postId);
    },
    onError: (e, text) => {
      if (e instanceof SocialError && e.code === 'text_too_long') toast(t('social.commentTooLong', { over: Math.max(1, text.trim().length - max) }));
      else if (e instanceof SocialError && (e.code === 'comment_not_found' || e.code === 'post_not_found')) {
        toast(t('social.commentGone'));
        refreshComments(queryClient, postId);
        onClose();
      } else toast(t('social.editFailed'));
    },
  });
  return (
    <InputDialog
      multiline
      title={t('social.editTitle')}
      label={t('social.editTitle')}
      initialValue={row.text}
      placeholder={t('social.commentPlaceholder')}
      maxLength={max}
      submitLabel={t('social.editSave')}
      busy={save.isPending}
      onSubmit={(value, close) => save.mutate(value, { onSuccess: close })}
      onClose={onClose}
    />
  );
}

function DeleteCommentDialog({ row, byAuthor, onDone, onClose }: { row: CommentRow; byAuthor: boolean; onDone: () => void; onClose: () => void }) {
  const toast = useToast();
  const del = useMutation({
    mutationFn: () => deleteComment(row.id),
    onSuccess: () => {
      track('social.comment_deleted', { by: byAuthor ? 'post_author' : 'commenter' });
      toast(t('social.deleteDone'));
      onDone();
    },
    onError: () => {
      toast(t('social.deleteFailed'));
      onDone();
    },
  });
  return (
    <ConfirmDialog
      title={t('social.deleteTitle')}
      body={t('social.deleteWarn')}
      cancelLabel={t('common.cancel')}
      confirmLabel={t('social.delete')}
      busy={del.isPending}
      onConfirm={(close) => del.mutate(undefined, { onSuccess: close, onError: close })}
      onClose={onClose}
    />
  );
}

// 動態卡片上的留言：開一個底部面板，裡面是完整的留言與輸入框
export function CommentsSheet({ postId, postKind, postAuthorId, onClose }: { postId: string; postKind: PostKind; postAuthorId: string; onClose: () => void }) {
  const c = useComposer(postId, postKind, { survivesSamePage: false });
  return (
    <Sheet label={t('social.commentsTitle')} onClose={onClose} size="tall">
      <div className="flex flex-col gap-3">
        <h2 className="m-0 text-card-title font-bold">{t('social.commentsTitle')}</h2>
        <CommentsList postId={postId} postKind={postKind} postAuthorId={postAuthorId} composer={c} />
      </div>
    </Sheet>
  );
}
