import { Link } from 'react-router';
import type { WishCookRef } from '../../data/wishes.ts';
import { usePhotoUrls } from '../../data/hooks.ts';
import { t } from '../../i18n/index.ts';
import { Icon } from '../shell/Icon.tsx';
import { markImageSeen, seenImageAttrs } from '../../ui/seenImage.ts';

// 想做的來源是一筆紀錄：40px 方形代表照、「阿美的紅燒肉」（自己的寫「你的紅燒肉」）、「›」，點了進那筆紀錄（17 畫面 1、10）
export function SourceCookCard({ cookRef }: { cookRef: WishCookRef }) {
  const { id: cookId, authorName, thumb_path: thumbPath, title, mine } = cookRef;
  const urls = usePhotoUrls(thumbPath ? [thumbPath] : []);
  const url = thumbPath ? urls.data?.[thumbPath] : undefined;
  const label = mine
    ? t('wish.sourceMine', { dish: title })
    : authorName
      ? t('wish.sourceFriend', { name: authorName, dish: title })
      : t('wish.sourceFriendNoName');
  return (
    <Link data-press="fill" to={`/cook/${cookId}`} className="flex w-full items-center gap-3 rounded-card border border-solid border-line p-2 text-ink no-underline">
      <span className="grid size-10 shrink-0 place-items-center overflow-hidden rounded-thumb bg-surface-2 text-ink-muted">
        {url ? <img src={url} alt="" {...seenImageAttrs(url)} onLoad={() => markImageSeen(url)} className="size-full object-cover" /> : <Icon name="pot" size={20} />}
      </span>
      <span className="min-w-0 flex-1 truncate text-list font-bold">{label}</span>
      <Icon name="right" size={16} className="text-ink-muted" />
    </Link>
  );
}
