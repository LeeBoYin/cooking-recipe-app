import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { newId } from '@zhusha/core';
import { getIdentityName } from '../../data/account.ts';
import { useSession } from '../../data/auth.ts';
import { useAvatar, useTextLimit } from '../../data/hooks.ts';
import { SocialError, addComment, deleteComment, listComments, type CommentRow } from '../../data/social.ts';
import { track } from '../../data/track.ts';
import { t } from '../../i18n/index.ts';
import { Button } from '../../ui/Button.tsx';
import { MultilineInput } from '../../ui/MultilineInput.tsx';
import { Sheet } from '../../ui/Sheet.tsx';
import { Avatar } from '../me/Avatar.tsx';
import { CookBody } from '../body/CookBody.tsx';
import { dayLabelFromTimestamp } from '../mine/model.ts';
import { useToast } from '../shell/Toast.tsx';
import { socialKey, type PostKind } from './ReactionBar.tsx';

const commentsKey = (postId: string) => ['comments', postId] as const;

export function useComments(postId: string) {
  return useQuery({ queryKey: commentsKey(postId), queryFn: () => listComments(postId) });
}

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

function CommentItem({
  row,
  canDelete,
  onReply,
  onDelete,
  nested,
}: {
  row: CommentRow;
  canDelete: boolean;
  onReply?: () => void;
  onDelete: () => void;
  nested?: boolean;
}) {
  const avatar = useAvatar(row.userId ?? undefined);
  const name = useQuery({ queryKey: ['identity-name', row.userId], queryFn: () => getIdentityName(row.userId as string), enabled: !!row.userId });
  return (
    <div className={`flex gap-2 ${nested ? 'ml-9' : ''}`}>
      <Avatar photo={avatar.data} name={name.data || '?'} size={nested ? 24 : 30} />
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="flex items-baseline gap-2">
          <b className="truncate text-caption">
            <CommenterName userId={row.userId} />
          </b>
          <span className="shrink-0 text-small text-ink-muted">{dayLabelFromTimestamp(row.createdAt)}</span>
        </span>
        <CookBody body={row.text} className="text-caption" />
        <span className="flex gap-1">
          {onReply && (
            <button type="button" onClick={onReply} className="min-h-11 border-0 bg-transparent pr-3 text-small text-ink-muted">
              {t('social.reply')}
            </button>
          )}
          {canDelete && (
            <button type="button" onClick={onDelete} className="min-h-11 border-0 bg-transparent pr-3 text-small text-ink-muted">
              {t('social.delete')}
            </button>
          )}
        </span>
      </div>
    </div>
  );
}

// 留言與回覆（02 J）：回覆只有一層。留言的人可以刪自己的，動態的作者可以刪底下任何人的。
// 輸入用共用的多行輸入框（可以列點與貼連結），顯示照內文格式。
export function CommentsSection({ postId, postKind, postAuthorId }: { postId: string; postKind: PostKind; postAuthorId: string }) {
  const me = useSession()?.user.id;
  const comments = useComments(postId);
  const toast = useToast();
  const queryClient = useQueryClient();
  const max = useTextLimit('comment');
  const [text, setText] = useState('');
  const [replyTo, setReplyTo] = useState<CommentRow | null>(null);
  const [deleting, setDeleting] = useState<CommentRow | null>(null);
  const replyName = useQuery({
    queryKey: ['identity-name', replyTo?.userId ?? null],
    queryFn: () => getIdentityName(replyTo?.userId as string),
    enabled: !!replyTo?.userId,
  });
  const target = postKind === 'member_joined' ? 'welcome' : postKind;

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: commentsKey(postId) });
    void queryClient.invalidateQueries({ queryKey: socialKey(postId) });
  };

  const send = useMutation({
    mutationFn: () => addComment({ id: newId(), postId, text: text.trim(), parentId: replyTo?.id ?? null }),
    onSuccess: () => {
      track('social.comment', { target, reply: replyTo !== null });
      setText('');
      setReplyTo(null);
      refresh();
    },
    onError: (e) => {
      if (e instanceof SocialError && e.code === 'post_not_found') toast(t('social.commentGone'));
      else if (e instanceof SocialError && e.code === 'text_too_long') toast(t('social.commentTooLong', { over: Math.max(1, text.length - max) }));
      else toast(t('social.commentFailed'));
      refresh();
    },
  });

  const threads = buildThreads(comments.data ?? []);
  const canDelete = (r: CommentRow) => r.userId === me || postAuthorId === me;

  return (
    <div className="flex flex-col gap-3">
      {comments.isError ? (
        <p role="alert" className="m-0 text-caption text-error">{t('feed.loadError')}</p>
      ) : comments.data && threads.length === 0 ? (
        <p className="m-0 text-caption text-ink-muted">{t('social.commentsEmpty')}</p>
      ) : (
        threads.map((th) => (
          <div key={th.parentId} className="flex flex-col">
            {th.parent ? (
              <CommentItem row={th.parent} canDelete={canDelete(th.parent)} onReply={() => setReplyTo(th.parent)} onDelete={() => setDeleting(th.parent)} />
            ) : (
              <p className="m-0 text-caption text-ink-muted">{t('social.deleted')}</p>
            )}
            {th.replies.map((r) => (
              <CommentItem key={r.id} row={r} nested canDelete={canDelete(r)} onDelete={() => setDeleting(r)} />
            ))}
          </div>
        ))
      )}
      <div className="flex flex-col gap-2">
        {replyTo && (
          <span className="flex items-center gap-2 text-small text-ink-muted">
            <span className="min-w-0 flex-1 truncate">{t('social.replyingTo', { name: replyTo.userId ? (replyName.data ?? '') : t('social.someone') })}</span>
            <button type="button" onClick={() => setReplyTo(null)} className="min-h-11 border-0 bg-transparent px-2 text-small text-ink-muted">
              {t('social.replyCancel')}
            </button>
          </span>
        )}
        <div className="flex items-end gap-2">
          <div className="min-w-0 flex-1">
            <MultilineInput value={text} onChange={setText} maxLength={max} placeholder={t('social.commentPlaceholder')} minHeight={44} />
          </div>
          <Button className="shrink-0" disabled={text.trim() === '' || send.isPending} onClick={() => send.mutate()}>
            {t('social.commentSend')}
          </Button>
        </div>
      </div>
      {deleting && <DeleteCommentSheet row={deleting} onDone={refresh} onClose={() => setDeleting(null)} byAuthor={deleting.userId !== me} />}
    </div>
  );
}

function DeleteCommentSheet({ row, byAuthor, onDone, onClose }: { row: CommentRow; byAuthor: boolean; onDone: () => void; onClose: () => void }) {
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
    <Sheet label={t('social.deleteTitle')} onClose={onClose} locked={del.isPending}>
      {(close) => (
        <div className="flex flex-col gap-3">
          <h2 className="m-0 text-card-title font-bold">{t('social.deleteTitle')}</h2>
          <p className="m-0 text-caption text-ink-muted">{t('social.deleteWarn')}</p>
          <div className="flex gap-3">
            <Button variant="secondary" className="flex-1" disabled={del.isPending} onClick={close}>{t('common.cancel')}</Button>
            <Button variant="secondary" className="flex-[2] !text-error" disabled={del.isPending} onClick={() => del.mutate(undefined, { onSuccess: close, onError: close })}>
              {t('social.delete')}
            </Button>
          </div>
        </div>
      )}
    </Sheet>
  );
}

// 動態卡片上的留言：開一個底部面板，裡面是完整的留言與輸入框
export function CommentsSheet({ postId, postKind, postAuthorId, onClose }: { postId: string; postKind: PostKind; postAuthorId: string; onClose: () => void }) {
  return (
    <Sheet label={t('social.commentsTitle')} onClose={onClose} size="tall">
      <div className="flex flex-col gap-3">
        <h2 className="m-0 text-card-title font-bold">{t('social.commentsTitle')}</h2>
        <CommentsSection postId={postId} postKind={postKind} postAuthorId={postAuthorId} />
      </div>
    </Sheet>
  );
}
