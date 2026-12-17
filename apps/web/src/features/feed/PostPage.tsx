import { useQuery } from '@tanstack/react-query';
import { useParams } from 'react-router';
import { useSession } from '../../data/auth.ts';
import { loadPostCard } from '../../data/feed.ts';
import { listWishes } from '../../data/wishes.ts';
import { t } from '../../i18n/index.ts';
import { FeedSkeleton } from '../../ui/Skeleton.tsx';
import { Tag } from '../../ui/Tag.tsx';
import { EmptyState } from '../shell/EmptyState.tsx';
import { ClocheIllustration } from '../shell/illustrations/index.tsx';
import { TopBar } from '../shell/SubPage.tsx';
import { WishCard } from '../wish/WishList.tsx';
import { FeedCard } from './FeedCards.tsx';

// /post/:id（02 G〈單一動態頁〉）：從通知點進來看一則分享的想做、一張歡迎卡片——和動態上同一張卡片，
// 底下是反應列與全部留言；紀錄用原本的 /cook/:id。看不到了（刪除、不分享了、封鎖）顯示說明，不跳回動態。
// 自己現在沒有分享的想做上面標「只有自己看得到」。
export function PostPage() {
  const { id = '' } = useParams();
  const me = useSession()?.user.id;
  const post = useQuery({ queryKey: ['post-card', id], queryFn: () => loadPostCard(id), enabled: id !== '' });
  // 自己的想做要查本體才知道現在有沒有分享：沒分享過的沒有動態；取消分享的動態還在，只有自己看得到
  const wishes = useQuery({
    queryKey: ['wishes'],
    queryFn: () => listWishes(),
    enabled: post.data === null || (post.data?.kind === 'wish' && post.data.authorId === me),
  });
  const mine = wishes.data?.find((w) => w.id === id);
  const onlyMeTag = mine && !mine.shared_to_feed && (
    <div className="mb-2 flex">
      <Tag kind="type" icon="lock">{t('common.onlyMeTag')}</Tag>
    </div>
  );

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
  if (post.data) {
    return (
      <section className="pb-8">
        <TopBar srTitle={t('post.title')} />
        {onlyMeTag}
        {/* key：從一則直接換到另一則（點推播）時整張重來，打到一半的留言不會帶過去 */}
        <FeedCard key={id} item={post.data} urls={undefined} inPage />
      </section>
    );
  }
  // 沒有動態可看：自己從沒分享過的想做（「我們之間」點自己那一邊會到這裡）顯示想做頁的那張卡片，其他是看不到了
  return (
    <section className="pb-8">
      <TopBar srTitle={t('post.title')} />
      {mine ? (
        <>
          {onlyMeTag}
          <WishCard wish={mine} />
        </>
      ) : wishes.isPending ? (
        <FeedSkeleton count={1} />
      ) : (
        <EmptyState illustration={<ClocheIllustration />} body={t('notifications.postGone')} />
      )}
    </section>
  );
}
