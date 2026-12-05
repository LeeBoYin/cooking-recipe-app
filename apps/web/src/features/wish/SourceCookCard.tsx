import { Link } from 'react-router';
import { usePhotoUrls } from '../../data/hooks.ts';
import { t } from '../../i18n/index.ts';
import { Icon } from '../shell/Icon.tsx';

// 想做的來源是朋友的一筆紀錄：40px 方形代表照、「阿美的紀錄」、「›」，點了進那筆紀錄（17 畫面 1、10）
export function SourceCookCard({ cookId, authorName, thumbPath }: { cookId: string; authorName: string | null; thumbPath: string | null }) {
  const urls = usePhotoUrls(thumbPath ? [thumbPath] : []);
  const url = thumbPath ? urls.data?.[thumbPath] : undefined;
  const label = authorName ? t('wish.sourceFriend', { name: authorName }) : t('wish.sourceFriendNoName');
  return (
    <Link to={`/cook/${cookId}`} className="flex w-full items-center gap-3 rounded-card border border-solid border-line p-2 text-ink no-underline">
      <span className="grid size-10 shrink-0 place-items-center overflow-hidden rounded-thumb bg-surface-2 text-ink-muted">
        {url ? <img src={url} alt="" loading="lazy" className="size-full object-cover" /> : <Icon name="pot" size={20} />}
      </span>
      <span className="min-w-0 flex-1 truncate text-list font-bold">{label}</span>
      <Icon name="right" size={16} className="text-ink-muted" />
    </Link>
  );
}
