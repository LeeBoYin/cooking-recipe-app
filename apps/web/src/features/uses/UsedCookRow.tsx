import { Link } from 'react-router';
import { t } from '../../i18n/index.ts';
import { dayLabel } from '../mine/model.ts';
import type { UsedItem } from './model.ts';

// 用了、用在的一個小卡：代表照 40px、菜名（這一次的名字）、做的日期。來源已刪除時只有「已刪除的紀錄」
export function UsedCookRow({ item, url, link = false }: { item: UsedItem; url?: string; link?: boolean }) {
  const body = (
    <>
      <span className="size-10 shrink-0 overflow-hidden rounded-tag bg-surface-2">
        {!item.deleted && url && <img src={url} alt="" loading="lazy" className="size-full object-cover" />}
      </span>
      <span className="flex min-w-0 flex-col">
        {item.deleted ? (
          <span className="text-list text-ink-muted">{t('record.sources.deleted')}</span>
        ) : (
          <>
            <span className="truncate text-list text-ink">
              {item.title}
              {item.occasion && <span className="text-small text-ink-muted">・{item.occasion}</span>}
            </span>
            {item.cookedOn && <span className="text-small text-ink-muted">{dayLabel(item.cookedOn)}</span>}
          </>
        )}
      </span>
    </>
  );
  const cls = 'flex min-w-0 items-center gap-3 text-left font-[inherit] no-underline';
  if (link && item.cookId && !item.deleted) return <Link to={`/cook/${item.cookId}`} className={cls}>{body}</Link>;
  return <div className={cls}>{body}</div>;
}
