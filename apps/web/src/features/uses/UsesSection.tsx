import { usePhotoUrls } from '../../data/hooks.ts';
import type { CookUse } from '../../data/cooks.ts';
import { t } from '../../i18n/index.ts';
import { fromCookUse } from './model.ts';
import { UsedCookRow } from './UsedCookRow.tsx';

const USED_IN_SHOWN = 5;

// 一筆紀錄頁（17 第五節）：「用了」一行一個小卡；被別的紀錄用過時，再下面一段「用在」，最多列 5 個，多的加「還有 N 筆」。
// 只顯示直接的一層，點了到那一筆
export function UsesSection({ uses }: { uses: CookUse[] }) {
  const used = uses.filter((u) => u.direction === 'uses').map(fromCookUse);
  const usedInAll = uses.filter((u) => u.direction === 'used_in').map(fromCookUse);
  const usedIn = usedInAll.slice(0, USED_IN_SHOWN);
  const urls = usePhotoUrls([...used, ...usedIn].flatMap((u) => (u.thumbPath && !u.deleted ? [u.thumbPath] : [])));
  if (used.length === 0 && usedInAll.length === 0) return null;

  const group = (title: string, items: typeof used) => (
    <section className="flex flex-col gap-1">
      <h3 className="m-0 text-caption font-normal text-ink-muted">{title}</h3>
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {items.map((u) => (
          <li key={u.key}>
            <UsedCookRow item={u} url={u.thumbPath ? urls.data?.[u.thumbPath] : undefined} link />
          </li>
        ))}
      </ul>
    </section>
  );

  return (
    <div className="mt-4 flex flex-col gap-3">
      {used.length > 0 && group(t('cook.uses.title'), used)}
      {usedInAll.length > 0 && (
        <>
          {group(t('cook.usedIn.title'), usedIn)}
          {usedInAll.length > USED_IN_SHOWN && (
            <p className="m-0 -mt-2 text-small text-ink-muted">{t('cook.usedIn.more', { count: usedInAll.length - USED_IN_SHOWN })}</p>
          )}
        </>
      )}
    </div>
  );
}
