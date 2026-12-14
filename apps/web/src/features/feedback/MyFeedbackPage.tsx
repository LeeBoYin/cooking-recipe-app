// 你的回報（17 畫面 8c）：從「煮啥回覆了你的回報」的通知進來。不顯示截圖。
import { useQuery } from '@tanstack/react-query';
import { useParams } from 'react-router';
import { getMyFeedback } from '../../data/feedback.ts';
import { formatDate, t } from '../../i18n/index.ts';
import { RowsSkeleton } from '../../ui/Skeleton.tsx';
import { Tag } from '../../ui/Tag.tsx';
import { SubPage } from '../shell/SubPage.tsx';

export function MyFeedbackPage() {
  const { id = '' } = useParams();
  const query = useQuery({ queryKey: ['my-feedback', id], queryFn: () => getMyFeedback(id) });
  const item = query.data;
  return (
    <SubPage title={t('feedback.mine.title')}>
      {query.isError ? (
        <p role="alert" className="m-0 text-caption text-error">{t('feedback.mine.loadError')}</p>
      ) : item === undefined ? (
        <RowsSkeleton />
      ) : item === null ? (
        <p className="m-0 text-caption text-ink-muted">{t('feedback.mine.gone')}</p>
      ) : (
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <div className="flex items-center gap-2">
              <Tag kind="relation">{t(`feedback.kind.${item.kind}`)}</Tag>
              <span className="text-small text-ink-muted">{formatDate(item.createdAt, { dateStyle: 'medium' })}</span>
            </div>
            <p className="m-0 break-words whitespace-pre-wrap text-body leading-relaxed">{item.message}</p>
          </div>
          {item.reply && (
            <div className="flex flex-col gap-2 border-t border-solid border-divider pt-4">
              <h2 className="m-0 text-list font-bold">{t('feedback.mine.reply')}</h2>
              <p className="m-0 break-words whitespace-pre-wrap text-body leading-relaxed">{item.reply}</p>
            </div>
          )}
        </div>
      )}
    </SubPage>
  );
}
