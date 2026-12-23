import { useQuery } from '@tanstack/react-query';
import { useParams } from 'react-router';
import { useSession } from '../../data/auth.ts';
import { cookExtrasQueryOptions, cookPhotosQueryOptions, cookQueryOptions } from '../../data/cookQueries.ts';
import { getPhotoHint, hintToPhotos } from '../../data/photoHints.ts';
import { useScreenReady } from '../../perf/marks.ts';
import { Carousel, CookLoading, OwnCookPage } from '../mine/CookPage.tsx';
import { CookSkeleton } from '../../ui/Skeleton.tsx';
import { TopBar } from '../shell/SubPage.tsx';
import { FriendCookPage } from './FriendCookPage.tsx';

// /cook/:id：自己的紀錄進完整的一筆紀錄頁（可編輯），朋友的進唯讀的一筆紀錄頁。
// 紀錄、照片、其餘（來源、用了、歷程、接著誰做、作者名字、我也想做／做過了，資料庫一次回傳）同時開始抓，
// 三邊都到了才畫整頁：內容不會一段一段往下推。其餘讀失敗不擋（各區塊自己讀）。
// 從動態點進來時，等的這一下先用動態已經有的菜名與照片把頂端畫出來。
// key：從一筆直接換到另一筆（點推播）時整頁重來，編輯到一半的內容與留言不會帶到另一筆。
export function CookRoute() {
  const { id = '' } = useParams();
  const userId = useSession()?.user.id;
  const cook = useQuery(cookQueryOptions(id));
  const photos = useQuery(cookPhotosQueryOptions(id));
  const extras = useQuery(cookExtrasQueryOptions(id));
  useScreenReady('cook', !!cook.data && !photos.isPending && !extras.isPending, cook.dataUpdatedAt, photos.dataUpdatedAt, extras.dataUpdatedAt);
  if (cook.isPending || photos.isPending || extras.isPending) {
    const hint = getPhotoHint(id);
    if (!hint) return <CookLoading />;
    return (
      <section className="pb-28">
        <TopBar className="" title={hint.title} />
        <Carousel cookId={id} photos={hintToPhotos(hint)} />
        <div className="mt-3">
          <CookSkeleton photo={hint.photos.length === 0} />
        </div>
      </section>
    );
  }
  if (cook.data && cook.data.user_id !== userId && cook.data.status === 'published' && !cook.data.deleted_at) {
    return <FriendCookPage key={id} cook={cook.data} />;
  }
  return <OwnCookPage key={id} />;
}
