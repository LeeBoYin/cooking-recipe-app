import { t } from '../../i18n/index.ts';
import { CommentsSection } from './Comments.tsx';
import { ReactionBar, type PostKind } from './ReactionBar.tsx';

// 一筆紀錄頁底部：反應列與留言（17 畫面 2）。留言數按下去捲到留言
export function SocialSection({ postId, postKind, postAuthorId }: { postId: string; postKind: PostKind; postAuthorId: string }) {
  return (
    <section className="mt-5 flex flex-col gap-2" aria-label={t('social.commentsTitle')}>
      <ReactionBar postId={postId} postKind={postKind} onOpenComments={() => document.getElementById(`comments-${postId}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })} />
      <div id={`comments-${postId}`} className="scroll-mt-16">
        <CommentsSection postId={postId} postKind={postKind} postAuthorId={postAuthorId} />
      </div>
    </section>
  );
}
