import { useQuery } from '@tanstack/react-query';
import { useParams } from 'react-router';
import { loadPostCard } from '../../data/feed.ts';
import { t } from '../../i18n/index.ts';
import { TopBar } from '../shell/SubPage.tsx';
import { FeedCard } from './FeedCards.tsx';

// /post/:id（02 G〈單一動態頁〉）：從通知點進來看一則分享的想做、一張歡迎卡片——和動態上同一張卡片，
// 底下是反應列與全部留言；紀錄用原本的 /cook/:id。看不到了（刪除、不分享了、封鎖）顯示說明，不跳回動態。
export function PostPage() {
  const { id = '' } = useParams();
  const post = useQuery({ queryKey: ['post-card', id], queryFn: () => loadPostCard(id), enabled: id !== '' });

  if (post.isError) {
    return (
      <section>
        <TopBar srTitle={t('post.title')} />
        <p role="alert" className="m-0 pt-24 text-center text-caption text-error">{t('feed.loadError')}</p>
      </section>
    );
  }
  if (post.isPending) {
    return (
      <section>
        <TopBar srTitle={t('post.title')} />
        <p className="m-0 pt-24 text-center text-caption text-ink-muted">{t('common.loading')}</p>
      </section>
    );
  }
  if (!post.data) {
    return (
      <section>
        <TopBar srTitle={t('post.title')} />
        <p className="m-0 pt-24 text-center text-caption text-ink-muted">{t('notifications.postGone')}</p>
      </section>
    );
  }
  return (
    <section className="pb-8">
      <TopBar srTitle={t('post.title')} />
      <FeedCard item={post.data} urls={undefined} inPage />
    </section>
  );
}
