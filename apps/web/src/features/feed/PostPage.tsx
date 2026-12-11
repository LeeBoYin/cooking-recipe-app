import { useQuery } from '@tanstack/react-query';
import { useParams } from 'react-router';
import { loadPostCard } from '../../data/feed.ts';
import { listWishes } from '../../data/wishes.ts';
import { t } from '../../i18n/index.ts';
import { FeedSkeleton } from '../../ui/Skeleton.tsx';
import { Tag } from '../../ui/Tag.tsx';
import { TopBar } from '../shell/SubPage.tsx';
import { WishCard } from '../wish/WishList.tsx';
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
        <FeedSkeleton count={1} />
      </section>
    );
  }
  if (!post.data) return <NoPost id={id} />;
  return (
    <section className="pb-8">
      <TopBar srTitle={t('post.title')} />
      <FeedCard item={post.data} urls={undefined} inPage />
    </section>
  );
}

// 沒有動態可看：自己從沒分享過的想做（「我們之間」點自己那一邊會到這裡）顯示想做頁的那張卡片，其他是看不到了
function NoPost({ id }: { id: string }) {
  const wishes = useQuery({ queryKey: ['wishes'], queryFn: () => listWishes() });
  const mine = wishes.data?.find((w) => w.id === id);
  return (
    <section className="pb-8">
      <TopBar srTitle={t('post.title')} />
      {mine ? (
        <div className="flex flex-col items-start gap-2">
          {!mine.shared_to_feed && <Tag kind="type" icon="lock">{t('cook.privateTag')}</Tag>}
          <div className="self-stretch">
            <WishCard wish={mine} />
          </div>
        </div>
      ) : wishes.isPending ? (
        <FeedSkeleton count={1} />
      ) : (
        <p className="m-0 pt-24 text-center text-caption text-ink-muted">{t('notifications.postGone')}</p>
      )}
    </section>
  );
}
