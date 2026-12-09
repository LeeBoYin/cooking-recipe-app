import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { getIdentityName } from '../../data/account.ts';
import { t } from '../../i18n/index.ts';
import { dayLabel } from '../mine/model.ts';
import type { UsedItem } from './model.ts';
import { SeenImg } from '../../ui/SeenImg.tsx';

// 用了、用在的一個小卡：代表照 40px、菜名（這一次的名字）、做的日期。來源已刪除時只有「已刪除的紀錄」
export function UsedCookRow({ item, url, link = false }: { item: UsedItem; url?: string; link?: boolean }) {
  // 朋友做的：日期那一行加上名字
  const author = useQuery({
    queryKey: ['identity-name', item.authorId],
    queryFn: () => getIdentityName(item.authorId as string),
    enabled: !!item.authorId && !item.deleted,
  });
  const body = (
    <>
      <span className="size-10 shrink-0 overflow-hidden rounded-tag bg-surface-2">
        {!item.deleted && url && <SeenImg src={url} alt="" className="size-full object-cover" />}
      </span>
      <span className="flex min-w-0 flex-col">
        {item.deleted ? (
          <span className="text-list text-ink-muted">{t('record.sources.deleted')}</span>
        ) : (
          <>
            <span className="truncate text-list text-ink">
              {item.title}
              {item.subtitle && <span className="text-small text-ink-muted">・{item.subtitle}</span>}
            </span>
            {item.cookedOn && (
              <span className="text-small text-ink-muted">
                {author.data ? `${t('record.uses.by', { name: author.data })}・` : ''}
                {dayLabel(item.cookedOn)}
              </span>
            )}
          </>
        )}
      </span>
    </>
  );
  const cls = 'flex min-w-0 items-center gap-3 text-left font-[inherit] no-underline';
  if (link && item.cookId && !item.deleted) return <Link to={`/cook/${item.cookId}`} className={cls}>{body}</Link>;
  return <div className={cls}>{body}</div>;
}
