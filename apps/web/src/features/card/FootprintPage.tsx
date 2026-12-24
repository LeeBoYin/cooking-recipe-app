// 9b 拼一張（02 L〈料理足跡與紀錄圖卡〉、17 第七節〈拼一張的畫布〉）：自己做過的菜拼成一張圖。圖在手機上畫，不上傳。
import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { listMyVersions } from '../../data/cooks.ts';
import { listCookPhotoRows, listMyPublishedCookRows } from '../../data/footprint.ts';
import { signPhotoUrls } from '../../data/photos.ts';
import { publicOrigin } from '../../data/publicOrigin.ts';
import { track } from '../../data/track.ts';
import { t } from '../../i18n/index.ts';
import { InputDialog } from '../../ui/InputDialog.tsx';
import { FootprintsIllustration } from '../shell/illustrations/index.tsx';
import { todayLocal } from '../uses/model.ts';
import { arrangeHint, useArrangement, useBitmaps, useCardSize, useRendered } from './CardParts.tsx';
import type { HitArea } from './CollageCanvas.tsx';
import type { LayoutOption } from './CollageControls.tsx';
import { CollageScreen, useCollageUi } from './CollageScreen.tsx';
import { PickSheet, SwapSheet } from './CollageSheets.tsx';
import {
  TITLE_MAX,
  arrangementCount,
  availableRanges,
  collagePhotos,
  compose,
  dateLine,
  editableIds,
  inRange,
  layoutAfterEdit,
  swapChoices,
  swapPhoto,
  type CollagePhoto,
  type DateLine,
  type DayRow,
  type Layout,
  type Manual,
  type Range,
  type Unit,
} from './collage.ts';
import { drawFootprint, type FootprintHits } from './draw.ts';
import type { CardSize } from './model.ts';
import { HOME } from './view.ts';

// 第一次的提示看過幾次（記在手機）；點過照片或標題就直接記成看夠了
const HINT_KEY = 'card.collage.hint';
const HINT_TIMES = 3;

const LAYOUT_ICONS: Record<Layout, LayoutOption<Layout>['icon']> = {
  mosaic: 'layoutMosaic',
  full: 'layoutFull',
  polaroid: 'layoutPolaroid',
  days: 'layoutDays',
  grid: 'layoutGrid',
};

function dateText(line: DateLine | null): string {
  if (!line) return '';
  if (line.kind === 'since') return t('card.footprint.since', { year: line.year, month: line.month, day: line.day });
  if (line.kind === 'year') return t('card.footprint.year', { year: line.year });
  const { from, to } = line;
  const values = { year: from.year, month: from.month, day: from.day, toMonth: to.month, toDay: to.day };
  return from.year === to.year
    ? t('card.footprint.span', values)
    : t('card.footprint.spanAcross', { ...values, toYear: to.year });
}

// 「日子」左邊那一欄：12/20、12/14～20、12 月
function rowText(row: DayRow, unit: Unit | null): string {
  const [, month = 0, day = 0] = row.from.split('-').map(Number);
  if (unit === 'month') return t('card.footprint.month', { month });
  if (unit === 'day') return t('card.footprint.day', { month, day });
  const [, toMonth = 0, toDay = 0] = row.to.split('-').map(Number);
  return month === toMonth
    ? t('card.footprint.week', { month, day, toDay })
    : t('card.footprint.weekAcross', { month, day, toMonth, toDay });
}

export function FootprintPage() {
  const ui = useCollageUi();
  const [range, setRange] = useState<Range>('all');
  const [layout, setLayout] = useState<Layout>('mosaic');
  const [manual, setManual] = useState<Manual | null>(null);
  const [size, setSize] = useCardSize();
  // 不存到雲端，離開頁面就回到預設
  const [ownTitle, setOwnTitle] = useState('');
  const [picking, setPicking] = useState(false);
  // 「換照片」面板打開時的內容。記下整份、關掉才清：換掉後那張就不在圖上了，不能靠它決定面板在不在
  const [swapping, setSwapping] = useState<{ current: CollagePhoto; choices: CollagePhoto[]; removable: boolean } | null>(null);
  const [titling, setTitling] = useState(false);
  const load = useBitmaps();

  const cooks = useQuery({ queryKey: ['footprint'], queryFn: listMyPublishedCookRows });
  const versions = useQuery({ queryKey: ['footprint-versions'], queryFn: listMyVersions });
  const cookIds = cooks.data?.map((c) => c.id) ?? [];
  const photoRows = useQuery({
    queryKey: ['footprint-photos', cookIds],
    queryFn: () => listCookPhotoRows(cookIds),
    enabled: cookIds.length > 0,
  });

  const today = todayLocal();
  const starred = new Map((versions.data ?? []).flatMap((v) => (v.starred_cook_id ? [[v.id, v.starred_cook_id] as const] : [])));
  const ready = cooks.data !== undefined && versions.data !== undefined && (photoRows.data !== undefined || cookIds.length === 0);
  const photos = ready ? collagePhotos(cooks.data, photoRows.data ?? []) : [];
  const inside = inRange(photos, range, today);
  const composition = compose(layout, inside, manual, starred);
  const { placed, rows, unit } = composition;
  const [arrangement, nextArrangement] = useArrangement(`${composition.layout}:${size}`, placed.length || undefined);

  const title = ownTitle || t('card.footprint.title');
  const date = ready ? dateText(dateLine(range, cooks.data, today)) : '';
  const key =
    ready && placed.length > 0
      ? JSON.stringify([size, composition.layout, arrangement, title, date, placed.map((p) => [p.id, p.title]), rows?.map((r) => [r.from, r.to, r.photos.length])])
      : null;
  // 每一版成品的尺寸與可以點的位置
  const drawn = useRef(new WeakMap<Blob, { size: CardSize; hits: FootprintHits }>());
  const rendered = useRendered(key, async () => {
    // 簽名網址一次簽好
    await signPhotoUrls(placed.flatMap((p) => (composition.layout === 'full' ? [p.thumb, p.feed, p.full] : [p.thumb, p.feed])));
    const card = await drawFootprint({
      size,
      layout: composition.layout,
      arrangement,
      placed,
      rows,
      title,
      date,
      host: new URL(publicOrigin()).host,
      rowLabel: (row) => rowText(row, unit),
      yearLabel: (year) => t('card.footprint.year', { year }),
      load,
    });
    drawn.current.set(card.blob, { size, hits: card.hits });
    return card.blob;
  });
  const shown = rendered.shown ? drawn.current.get(rendered.shown) : undefined;

  // 第一次做好圖時提示可以點
  const hinted = useRef(false);
  const hasShown = shown !== undefined;
  useEffect(() => {
    if (!hasShown || hinted.current) return;
    hinted.current = true;
    const seen = Number(localStorage.getItem(HINT_KEY) ?? 0);
    if (seen >= HINT_TIMES) return;
    localStorage.setItem(HINT_KEY, String(seen + 1));
    ui.show(t('card.collage.hint'), 3000);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasShown]);
  const tapped = () => {
    localStorage.setItem(HINT_KEY, String(HINT_TIMES));
    ui.setFlash(null);
    ui.setChoosing(false);
  };

  const byId = new Map(placed.map((p) => [p.id, p]));
  const hits: HitArea[] = shown
    ? [
        ...shown.hits.photos.flatMap(({ id, rect, angle }) => {
          const photo = byId.get(id);
          if (!photo) return [];
          return [
            {
              key: id,
              rect,
              angle,
              label: t('card.collage.swapPhoto', { dish: photo.title }),
              onClick: () => {
                tapped();
                setSwapping({ current: photo, choices: swapChoices(photo, inside, composition), removable: placed.length > 1 });
              },
            },
          ];
        }),
        {
          key: 'title',
          rect: shown.hits.title,
          label: t('card.collage.editTitle'),
          onClick: () => {
            tapped();
            setTitling(true);
          },
        },
      ]
    : [];

  const ids = () => editableIds(manual, placed);

  const empty = ready && photos.length === 0;
  const failed = cooks.isError || versions.isError || photoRows.isError;
  const message = failed ? (
    <p role="alert" className="m-0 text-caption text-ink-muted">
      {t('card.loadError')}
    </p>
  ) : empty ? (
    <div className="flex flex-col items-center gap-3 text-center">
      <FootprintsIllustration />
      <p className="m-0 text-caption text-ink-muted">{t('card.footprint.empty')}</p>
    </div>
  ) : undefined;

  const layouts: LayoutOption<Layout>[] = composition.available.map((id) => ({ id, label: t(`card.layout.${id}`), icon: LAYOUT_ICONS[id] }));
  const chooseLayout = (next: Layout) => {
    // 再點一次選中的版型：換下一種排法
    if (next === composition.layout) {
      const total = arrangementCount(next, placed.length, size);
      if (total === 1) return;
      nextArrangement(total);
      ui.setView(HOME);
      return;
    }
    setLayout(next);
    const count = compose(next, inside, manual, starred).placed.length;
    ui.announce(t(`card.layout.${next}`), arrangeHint(arrangementCount(next, count, size)));
  };

  return (
    <CollageScreen
      title={t('card.footprint.pageTitle')}
      ui={ui}
      size={size}
      shownSize={shown?.size}
      rendered={rendered}
      label={title}
      message={message}
      hits={hits}
      share={{
        filename: 'tsu-siann-footprint.jpg',
        onShared: (result) => track('footprint.shared', { range, layout: composition.layout, size, result }),
      }}
      controls={
        placed.length > 0 && !failed
          ? {
              layouts,
              layout: composition.layout,
              tools: [{ icon: 'photoPick', label: t('card.photos'), onClick: () => setPicking(true) }],
              onLayout: chooseLayout,
              onSize: (next) => {
                if (next === size) return;
                setSize(next);
                ui.announce(t(`card.size.${next}`));
              },
            }
          : null
      }
    >
      {picking && (
        <PickSheet
          photos={photos}
          ranges={availableRanges(cooks.data ?? [], today)}
          range={range}
          today={today}
          layout={composition.layout}
          starred={starred}
          initial={placed.map((p) => p.id)}
          onDone={(nextRange, next) => {
            const pool = inRange(photos, nextRange, today);
            const auto = compose(composition.layout, pool, null, starred);
            const unchanged = nextRange === range && next.join() === placed.map((p) => p.id).join();
            // 沒改就維持原狀；和自動挑的一樣就照自動的規則
            if (unchanged) return;
            const picked = next.join() === auto.placed.map((p) => p.id).join() ? null : { ids: next };
            const count = picked ? next.length : pool.length;
            if (nextRange !== range) ui.setView(HOME);
            setRange(nextRange);
            setManual(picked);
            setLayout(layoutAfterEdit(composition.layout, count));
          }}
          onClose={() => setPicking(false)}
        />
      )}
      {swapping && (
        <SwapSheet
          current={swapping.current.id}
          choices={swapping.choices.map((p) => ({ id: p.id, thumb: p.thumb, label: t('card.collage.thumb', { dish: p.title }) }))}
          removable={swapping.removable}
          onSwap={(next) => {
            const { id } = swapping.current;
            if (next !== id) setManual({ ids: swapPhoto(ids(), id, next), unit: unit ?? undefined });
          }}
          onRemove={() => {
            const rest = ids().filter((id) => id !== swapping.current.id);
            setManual({ ids: rest, unit: unit ?? undefined });
            setLayout(layoutAfterEdit(composition.layout, rest.length));
          }}
          onClose={() => setSwapping(null)}
        />
      )}
      {titling && (
        <InputDialog
          title={t('card.collage.editTitle')}
          label={t('card.collage.titleLabel')}
          initialValue={title}
          maxLength={TITLE_MAX}
          allowEmpty
          submitLabel={t('card.pick.done')}
          onSubmit={(value, close) => {
            const next = value.trim();
            setOwnTitle(next === t('card.footprint.title') ? '' : next);
            close();
          }}
          onClose={() => setTitling(false)}
        />
      )}
    </CollageScreen>
  );
}
