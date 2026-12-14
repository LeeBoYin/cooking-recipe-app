// 9c「選照片」：挑圖卡要放哪幾張。點的順序就是圖卡上的順序，第一張是大圖；按「完成」才套用。
import { useState } from 'react';
import type { CookPhoto } from '../../data/cooks.ts';
import { usePhotoUrls } from '../../data/hooks.ts';
import { t } from '../../i18n/index.ts';
import { Button } from '../../ui/Button.tsx';
import { SeenImg } from '../../ui/SeenImg.tsx';
import { Sheet } from '../../ui/Sheet.tsx';
import { MAX_CARD_PHOTOS } from './model.ts';

export function PhotoPickSheet({
  photos,
  initial,
  onDone,
  onClose,
}: {
  photos: CookPhoto[];
  initial: string[];
  onDone: (ids: string[]) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState(initial);
  const urls = usePhotoUrls(photos.map((p) => p.thumb_path));
  return (
    <Sheet
      label={t('card.photos')}
      onClose={onClose}
      size="tall"
      footer={(close) => (
        <Button
          className="w-full"
          disabled={draft.length === 0}
          onClick={() => {
            onDone(draft);
            close();
          }}
        >
          {t('card.pick.done')}
        </Button>
      )}
    >
      <h2 className="m-0 text-card-title font-bold">{t('card.photos')}</h2>
      <p className="m-0 mb-3 text-caption text-ink-muted">{t('card.photos.hint', { max: MAX_CARD_PHOTOS })}</p>
      <ul className="m-0 grid list-none grid-cols-3 gap-2 p-0">
        {photos.map((p, i) => {
          const order = draft.indexOf(p.id) + 1;
          const url = urls.data?.[p.thumb_path];
          return (
            <li key={p.id}>
              <button
                type="button"
                aria-pressed={order > 0}
                aria-label={order > 0 ? t('card.photos.itemPicked', { n: i + 1, order }) : t('card.photos.item', { n: i + 1 })}
                disabled={order === 0 && draft.length >= MAX_CARD_PHOTOS}
                onClick={() => setDraft((prev) => (prev.includes(p.id) ? prev.filter((id) => id !== p.id) : [...prev, p.id]))}
                className="relative block aspect-square w-full overflow-hidden rounded-tag border-0 bg-surface-2 p-0 disabled:opacity-40"
              >
                {url && <SeenImg src={url} alt="" className="size-full object-cover" />}
                {order > 0 && <span aria-hidden className="absolute inset-0 rounded-tag border-2 border-solid border-brand" />}
                <span
                  aria-hidden
                  className={`absolute top-1.5 right-1.5 grid size-6 place-items-center rounded-full border border-solid text-small font-bold ${order > 0 ? 'border-brand bg-brand text-on-brand' : 'border-line bg-bg/70'}`}
                >
                  {order > 0 && order}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </Sheet>
  );
}
