import { useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { listMyCooked, type CookMyCooked, type MyCookedPage } from '../../data/myCooked.ts';
import { usePhotoUrls } from '../../data/hooks.ts';
import { t } from '../../i18n/index.ts';
import { LoadMore } from '../../ui/LoadMore.tsx';
import { SeenImg } from '../../ui/SeenImg.tsx';
import { Sheet } from '../../ui/Sheet.tsx';
import { dayLabel } from '../mine/model.ts';
import { Icon } from '../shell/Icon.tsx';
import { ymdText } from '../wish/WishList.tsx';

const LINE = 'flex items-center gap-1.5 text-small text-ink-muted no-underline';

// 朋友的紀錄上的「你也做過這道」（02 C）：「我的菜」的圖示。只有自己看得到。
// 只有一筆：直接進那一筆（只標成做過了的想做到想做分頁）；不只一筆：打開面板列出來。只寫事實，不給次數
export function MyCookedHint({ cookId, cooked, text, className = '' }: { cookId: string; cooked: CookMyCooked; text: string; className?: string }) {
  const [open, setOpen] = useState(false);
  const inner = (
    <>
      <Icon name="recipes" size={16} className="shrink-0" />
      {text}
    </>
  );
  if (cooked.multiple) {
    return (
      <>
        <button type="button" onClick={() => setOpen(true)} className={`${LINE} ${className} border-0 bg-transparent p-0 text-left font-[inherit]`}>
          {inner}
        </button>
        {open && <MyCookedSheet cookId={cookId} onClose={() => setOpen(false)} />}
      </>
    );
  }
  const to = cooked.lastKind === 'cook' ? `/cook/${cooked.lastId}` : '/wishes';
  return (
    <Link to={to} className={`${LINE} ${className}`}>
      {inner}
    </Link>
  );
}

// 做過同一道的每一筆，新的在前（紀錄有代表照的小圖；只標成做過了的想做寫「標成做過了」）
function MyCookedSheet({ cookId, onClose }: { cookId: string; onClose: () => void }) {
  const query = useInfiniteQuery({
    queryKey: ['published-cooks', 'cook-my-cooked-list', cookId],
    initialPageParam: null as MyCookedPage['next'],
    queryFn: ({ pageParam }) => listMyCooked(cookId, pageParam),
    getNextPageParam: (last) => last.next,
  });
  const items = query.data?.pages.flatMap((p) => p.items) ?? [];
  const urls = usePhotoUrls(items.flatMap((i) => (i.thumbPath ? [i.thumbPath] : [])));
  return (
    <Sheet label={t('cook.friend.cookedTitle')} onClose={onClose} size="tall">
      {() => (
        <div className="flex flex-col gap-3">
          <h2 className="m-0 text-card-title font-bold">{t('cook.friend.cookedTitle')}</h2>
          {query.isError ? (
            <p role="alert" className="m-0 text-caption text-error">{t('mine.loadError')}</p>
          ) : !query.data ? (
            <p className="m-0 text-caption text-ink-muted">{t('common.loading')}</p>
          ) : (
            <>
              <ul className="m-0 flex list-none flex-col p-0">
                {items.map((c) => {
                  const url = c.thumbPath ? urls.data?.[c.thumbPath] : undefined;
                  return (
                    <li key={`${c.kind}-${c.id}`}>
                      <Link
                        to={c.kind === 'cook' ? `/cook/${c.id}` : '/wishes'}
                        className="flex min-h-14 w-full items-center gap-3 py-1 text-ink no-underline"
                      >
                        <span className="size-10 shrink-0 overflow-hidden rounded-tag bg-surface-2">
                          {url && <SeenImg src={url} alt="" className="size-full object-cover" />}
                        </span>
                        <span className="flex min-w-0 flex-col">
                          <span className="truncate text-list">{c.title}</span>
                          <span className="text-small text-ink-muted">
                            {c.kind === 'wish' ? `${ymdText(c.on)}・${t('cook.friend.cookedWish')}` : dayLabel(c.on)}
                          </span>
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
              <LoadMore query={query} />
            </>
          )}
        </div>
      )}
    </Sheet>
  );
}
