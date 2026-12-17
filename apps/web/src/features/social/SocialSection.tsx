import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router';
import { COMMENTS_HASH } from '@zhusha/core';
import type { ReactNode } from 'react';
import { t } from '../../i18n/index.ts';
import { CommentsSection, useComments } from './Comments.tsx';
import { ReactionBar, type PostKind } from './ReactionBar.tsx';

// 一筆紀錄頁（與單一動態頁）底部：反應列與留言（17 畫面 2）。留言數按下去捲到留言。
// 網址帶 #comments（從留言類通知點進來）時，留言載入後捲到留言；每次打開（瀏覽紀錄的一筆）捲一次，
// 已經在這一頁時又點了推播也會再捲一次。不聚焦輸入框，所以不會跳出鍵盤
export function SocialSection({ postId, postKind, postAuthorId, extra }: { postId: string; postKind: PostKind; postAuthorId: string; extra?: ReactNode }) {
  const { hash, key } = useLocation();
  const comments = useComments(postId);
  const scrolledFor = useRef<string>(null);
  const scrollToComments = (behavior: ScrollBehavior) => document.getElementById(`comments-${postId}`)?.scrollIntoView({ behavior, block: 'start' });
  useEffect(() => {
    if (hash !== COMMENTS_HASH || scrolledFor.current === key || !comments.isSuccess) return;
    scrolledFor.current = key;
    // 等照片與內文排好版再捲，不然位置會被後來的內容推開
    const timer = window.setTimeout(() => scrollToComments('auto'), 250);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hash, key, comments.isSuccess, postId]);
  return (
    <section className="mt-5 flex flex-col gap-2" aria-label={t('social.commentsTitle')}>
      <ReactionBar postId={postId} postKind={postKind} onOpenComments={() => scrollToComments('smooth')} extra={extra} />
      <div id={`comments-${postId}`} className="scroll-mt-16">
        <CommentsSection postId={postId} postKind={postKind} postAuthorId={postAuthorId} />
      </div>
    </section>
  );
}
