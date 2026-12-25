import { useQuery } from '@tanstack/react-query';
import { usePhotoUrls } from '../../data/hooks.ts';
import type { WishWithAncestor } from '../../data/wishes.ts';
import { t } from '../../i18n/index.ts';
import { Sheet } from '../../ui/Sheet.tsx';
import { wishDateParts } from '../wish/model.ts';
import { wishesQueryOptions } from '../wish/queries.ts';
import { wishIsDone } from './model.ts';
import { SeenImg } from '../../ui/SeenImg.tsx';

// 自己的想做清單（和想做分頁共用同一份快取）
export const useWishList = () => useQuery(wishesQueryOptions);

// 「12/1 收進來」；往年「2025/12/1」
export function wishAddedText(createdAt: string): string {
  const p = wishDateParts(new Date(createdAt));
  const date = p.year ? t('wish.dateYmd', { year: p.year, month: p.month, day: p.day }) : t('wish.dateMd', { month: p.month, day: p.day });
  return t('wish.addedOn', { date });
}

// 縮圖：網址的縮圖 → 朋友紀錄的代表照 → 灰底
export function WishThumb({ wish }: { wish: WishWithAncestor }) {
  const friendPath = wish.source?.thumb_path ?? null;
  const urls = usePhotoUrls(friendPath ? [friendPath] : []);
  const src = wish.ancestors?.thumbnail_url ?? (friendPath ? urls.data?.[friendPath] : undefined);
  return (
    <span className="size-10 shrink-0 overflow-hidden rounded-tag bg-surface-2">
      {src && <SeenImg src={src} alt="" className="size-full object-cover" />}
    </span>
  );
}

// 17〈「參考了」與「用了」區塊〉：「＋ 從想做挑…」的面板。自己的想做，新的在前，做過了的也列出、加一行小字
export function WishPickSheet({ onPick, onClose }: { onPick: (wish: WishWithAncestor) => void; onClose: () => void }) {
  const wishes = useWishList();
  return (
    <Sheet label={t('record.wish.pickTitle')} onClose={onClose} size="tall">
      {(close) => (
        <div className="flex flex-col gap-3">
          <h2 className="m-0 text-card-title font-bold">{t('record.wish.pickTitle')}</h2>
          {wishes.isError ? (
            <p role="alert" className="m-0 text-caption text-error">{t('wish.error.generic')}</p>
          ) : !wishes.data ? (
            <p className="m-0 text-caption text-ink-muted">{t('common.loading')}</p>
          ) : wishes.data.length === 0 ? (
            <p className="m-0 text-caption text-ink-muted">{t('record.wish.empty')}</p>
          ) : (
            <ul className="m-0 flex list-none flex-col p-0">
              {wishes.data.map((w) => (
                <li key={w.id}>
                  <button
                    type="button"
                    onClick={() => { onPick(w); close(); }}
                    className="flex min-h-14 w-full items-center gap-3 border-0 bg-transparent px-0 py-1 text-left font-[inherit]"
                  >
                    <WishThumb wish={w} />
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate text-list text-ink">{w.title}</span>
                      <span className="text-small text-ink-muted">
                        {wishAddedText(w.created_at)}
                        {wishIsDone(w) ? `・${t('record.wish.done')}` : ''}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Sheet>
  );
}
