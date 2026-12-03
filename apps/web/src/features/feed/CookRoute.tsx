import { useQuery } from '@tanstack/react-query';
import { useParams } from 'react-router';
import { useSession } from '../../data/auth.ts';
import { getCook } from '../../data/cooks.ts';
import { t } from '../../i18n/index.ts';
import { OwnCookPage } from '../mine/CookPage.tsx';
import { FriendCookPage } from './FriendCookPage.tsx';

// /cook/:id：自己的紀錄進完整的一筆紀錄頁（可編輯），朋友的進唯讀的一筆紀錄頁
export function CookRoute() {
  const { id = '' } = useParams();
  const userId = useSession()?.user.id;
  const cook = useQuery({ queryKey: ['cook', id], queryFn: () => getCook(id), enabled: id !== '' });
  if (cook.isPending) return <p className="m-0 pt-24 text-center text-caption text-ink-muted">{t('common.loading')}</p>;
  if (cook.data && cook.data.user_id !== userId && cook.data.status === 'published' && !cook.data.deleted_at) {
    return <FriendCookPage cook={cook.data} />;
  }
  return <OwnCookPage />;
}
