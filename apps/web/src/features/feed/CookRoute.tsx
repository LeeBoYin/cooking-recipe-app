import { useQuery } from '@tanstack/react-query';
import { useParams } from 'react-router';
import { useSession } from '../../data/auth.ts';
import { getCook, getCookPhotos } from '../../data/cooks.ts';
import { getPhotoHint } from '../../data/photoHints.ts';
import { t } from '../../i18n/index.ts';
import { Carousel, OwnCookPage, hintToPhotos } from '../mine/CookPage.tsx';
import { TopBar } from '../shell/SubPage.tsx';
import { FriendCookPage } from './FriendCookPage.tsx';

// /cook/:id：自己的紀錄進完整的一筆紀錄頁（可編輯），朋友的進唯讀的一筆紀錄頁。
// 紀錄和照片的資料同時開始抓，兩邊都到了才畫整頁（照片晚到會把下面的內容往下推）；
// 從動態點進來時，等的這一下先用動態已經有的菜名與照片把頂端畫出來。
export function CookRoute() {
  const { id = '' } = useParams();
  const userId = useSession()?.user.id;
  const cook = useQuery({ queryKey: ['cook', id], queryFn: () => getCook(id), enabled: id !== '' });
  const photos = useQuery({ queryKey: ['cook-photos', id], queryFn: () => getCookPhotos(id), enabled: id !== '' });
  if (cook.isPending || photos.isPending) {
    const hint = getPhotoHint(id);
    if (!hint) return <p className="m-0 pt-24 text-center text-caption text-ink-muted">{t('common.loading')}</p>;
    return (
      <section className="pb-28">
        <TopBar title={hint.title} />
        <Carousel photos={hintToPhotos(hint)} />
      </section>
    );
  }
  if (cook.data && cook.data.user_id !== userId && cook.data.status === 'published' && !cook.data.deleted_at) {
    return <FriendCookPage cook={cook.data} />;
  }
  return <OwnCookPage />;
}
