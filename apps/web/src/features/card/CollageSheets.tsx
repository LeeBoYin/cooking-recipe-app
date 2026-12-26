// 「拼一張」與「做成圖卡」的底部面板（02 L、17 第七節〈拼一張的畫布〉）：「選照片」挑要放哪些、「換照片」把圖上的一張換掉。
import { useState, type ReactNode } from 'react';
import { usePhotoUrls } from '../../data/hooks.ts';
import { t } from '../../i18n/index.ts';
import { Button } from '../../ui/Button.tsx';
import { LoadMore } from '../../ui/LoadMore.tsx';
import { SeenImg } from '../../ui/SeenImg.tsx';
import { Sheet } from '../../ui/Sheet.tsx';
import { Tabs } from '../../ui/Tabs.tsx';
import { MAX_PHOTOS, compose, inRange, type CollagePhoto, type Layout, type Range } from './collage.ts';

const BATCH = 30;

// 面板上的一張照片：label 是按鈕的名稱
export interface Thumb {
  id: string;
  thumb: string;
  label: string;
}

// 三欄正方形縮圖；捲到快到底時接著載入下一批
function ThumbGrid<P extends { id: string; thumb: string }>({ photos, item }: { photos: P[]; item: (photo: P, image: ReactNode) => ReactNode }) {
  const [count, setCount] = useState(BATCH);
  const shown = photos.slice(0, count);
  const urls = usePhotoUrls(shown.map((p) => p.thumb));
  return (
    <>
      <ul className="m-0 grid list-none grid-cols-3 gap-2 p-0">
        {shown.map((p) => {
          const url = urls.data?.[p.thumb];
          return <li key={p.id}>{item(p, url && <SeenImg src={url} alt="" className="size-full object-cover" />)}</li>;
        })}
      </ul>
      <LoadMore
        query={{
          hasNextPage: count < photos.length,
          isFetchingNextPage: false,
          isFetchNextPageError: false,
          fetchNextPage: async () => setCount((n) => n + BATCH),
        }}
      />
    </>
  );
}

const THUMB = 'relative block aspect-square w-full overflow-hidden rounded-tag border-0 bg-surface-2 p-0';
const FRAME = 'absolute inset-0 rounded-tag border-2 border-solid border-brand';

// 可以挑的縮圖：挑中的加框、右上角標第幾張
function PickThumb({
  image,
  label,
  order,
  full,
  onToggle,
}: {
  image: ReactNode;
  label: string;
  // 第幾張；0 是沒挑
  order: number;
  // 挑滿了
  full: boolean;
  onToggle: () => void;
}) {
  return (
    <button type="button" aria-pressed={order > 0} aria-label={label} disabled={order === 0 && full} onClick={onToggle} className={`${THUMB} disabled:opacity-40`}>
      {image}
      {order > 0 && <span aria-hidden className={FRAME} />}
      <span
        aria-hidden
        className={`absolute top-1.5 right-1.5 grid size-6 place-items-center rounded-full border border-solid text-small font-bold ${order > 0 ? 'border-brand bg-brand text-on-brand' : 'border-line bg-bg/70'}`}
      >
        {order > 0 && order}
      </span>
    </button>
  );
}

const toggled = (ids: string[], id: string) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]);

function DoneButton({ disabled, onClick }: { disabled: boolean; onClick: () => void }) {
  return (
    <Button className="w-full" disabled={disabled} onClick={onClick}>
      {t('card.pick.done')}
    </Button>
  );
}

export function PickSheet({
  photos,
  ranges,
  range: initialRange,
  today,
  layout,
  max: ownMax,
  hint,
  starred,
  initial,
  onDone,
  onClose,
}: {
  // 全部的照片（各個範圍都從這裡切）
  photos: CollagePhoto[];
  ranges: Range[];
  range: Range;
  today: string;
  layout: Layout;
  // 個人圖卡的張數上限和說明不照版型
  max?: number;
  hint?: string;
  starred: ReadonlyMap<string, string>;
  // 圖上現在放的
  initial: string[];
  onDone: (range: Range, ids: string[]) => void;
  onClose: () => void;
}) {
  const [range, setRange] = useState(initialRange);
  const [draft, setDraft] = useState(initial);
  const inside = inRange(photos, range, today);
  // 這個範圍實際會用哪個版型（放不了時是大小拼），決定最多挑幾張
  const auto = compose(layout, inside, null, starred);
  const max = ownMax ?? MAX_PHOTOS[auto.layout];
  return (
    <Sheet
      label={t('card.photos')}
      onClose={onClose}
      size="tall"
      footer={(close) => (
        <DoneButton
          disabled={draft.length === 0}
          onClick={() => {
            onDone(range, draft);
            close();
          }}
        />
      )}
    >
      <h2 className="m-0 text-card-title font-bold">{t('card.photos')}</h2>
      {ranges.length > 0 && (
        <div className="flex-none">
          <Tabs
            variant="segmented"
            size="sm"
            label={t('card.range.label')}
            value={range}
            onChange={(next) => {
              if (next === range) return;
              setRange(next);
              // 換範圍就重新自動挑
              setDraft(compose(layout, inRange(photos, next, today), null, starred).placed.map((p) => p.id));
            }}
            items={ranges.map((id) => ({ id, label: t(`card.range.${id}`) }))}
          />
        </div>
      )}
      <p className="m-0 text-caption text-ink-muted">
        {hint ?? (auto.layout === 'days' ? t('card.collage.pickHintDays', { max }) : t('card.collage.pickHint', { max }))}
      </p>
      <ThumbGrid
        key={range}
        photos={inside}
        item={(p, image) => {
          const order = draft.indexOf(p.id) + 1;
          return (
            <PickThumb
              image={image}
              label={order > 0 ? t('card.collage.thumbPicked', { dish: p.title, order }) : t('card.collage.thumb', { dish: p.title })}
              order={order}
              full={draft.length >= max}
              onToggle={() => setDraft((prev) => toggled(prev, p.id))}
            />
          );
        }}
      />
    </Sheet>
  );
}

// 「做成圖卡」的「選照片」：這一筆的照片，點的順序就是圖上的順序，第一張是大圖
export function CookPickSheet({
  photos,
  max,
  initial,
  onDone,
  onClose,
}: {
  photos: { id: string; thumb: string }[];
  max: number;
  // 圖上現在放的
  initial: string[];
  onDone: (ids: string[]) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState(initial);
  return (
    <Sheet
      label={t('card.photos')}
      onClose={onClose}
      size="tall"
      footer={(close) => (
        <DoneButton
          disabled={draft.length === 0}
          onClick={() => {
            onDone(draft);
            close();
          }}
        />
      )}
    >
      <h2 className="m-0 text-card-title font-bold">{t('card.photos')}</h2>
      <p className="m-0 text-caption text-ink-muted">{t('card.photos.hint', { max })}</p>
      <ThumbGrid
        photos={photos}
        item={(p, image) => {
          const order = draft.indexOf(p.id) + 1;
          const n = photos.indexOf(p) + 1;
          return (
            <PickThumb
              image={image}
              label={order > 0 ? t('card.photos.itemPicked', { n, order }) : t('card.photos.item', { n })}
              order={order}
              full={draft.length >= max}
              onToggle={() => setDraft((prev) => toggled(prev, p.id))}
            />
          );
        }}
      />
    </Sheet>
  );
}

export function SwapSheet({
  current,
  choices,
  removable,
  onSwap,
  onRemove,
  onClose,
}: {
  current: string;
  // 第一個是目前這張
  choices: Thumb[];
  removable: boolean;
  onSwap: (id: string) => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  return (
    <Sheet
      label={t('card.collage.swapTitle')}
      onClose={onClose}
      size="tall"
      footer={
        removable
          ? (close) => (
              <button
                type="button"
                onClick={() => {
                  onRemove();
                  close();
                }}
                className="min-h-12 w-full border-0 bg-transparent text-body text-error"
              >
                {t('card.collage.remove')}
              </button>
            )
          : undefined
      }
    >
      {(close) => (
        <>
          <h2 className="m-0 text-card-title font-bold">{t('card.collage.swapTitle')}</h2>
          <ThumbGrid
            photos={choices}
            item={(p, image) => (
              <button
                type="button"
                aria-pressed={p.id === current}
                aria-label={p.label}
                onClick={() => {
                  onSwap(p.id);
                  close();
                }}
                className={THUMB}
              >
                {image}
                {p.id === current && <span aria-hidden className={FRAME} />}
              </button>
            )}
          />
        </>
      )}
    </Sheet>
  );
}
