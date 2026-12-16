// 9b 拼一張（02 L〈料理足跡與紀錄圖卡〉）：自己做過的菜拼成一張圖。圖在手機上畫，不上傳。
import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { listMyVersions } from '../../data/cooks.ts';
import { listCookCovers, listMyPublishedCookRows, type CoverPaths } from '../../data/footprint.ts';
import { signPhotoUrls } from '../../data/photos.ts';
import { publicOrigin } from '../../data/publicOrigin.ts';
import { usePhotoUrls } from '../../data/hooks.ts';
import { track } from '../../data/track.ts';
import { t } from '../../i18n/index.ts';
import { Button } from '../../ui/Button.tsx';
import { CheckRow } from '../../ui/CheckRow.tsx';
import { ListGroup, ListRow } from '../../ui/ListGroup.tsx';
import { SeenImg } from '../../ui/SeenImg.tsx';
import { Sheet } from '../../ui/Sheet.tsx';
import { Tabs } from '../../ui/Tabs.tsx';
import { FootprintsIllustration } from '../shell/illustrations/index.tsx';
import { TopBar } from '../shell/SubPage.tsx';
import { todayLocal } from '../uses/model.ts';
import { CardPreview, ShareBar, SizeTabs, useCardSize, useRendered } from './CardParts.tsx';
import { THUMB_CELL, drawFootprint, loadBitmap, type PhotoSource } from './draw.ts';
import { RANGES, dateLine, footprintDishes, type DateLine, type FootprintDish, type Layout, type Range } from './model.ts';

function dateText(line: DateLine | null): string {
  if (!line) return '';
  if (line.kind === 'since') return t('card.footprint.since', { year: line.year, month: line.month, day: line.day });
  if (line.kind === 'year') return t('card.footprint.year', { year: line.year });
  const { fromYear, fromMonth, toYear, toMonth } = line;
  return fromYear === toYear
    ? t('card.footprint.months', { year: toYear, from: fromMonth, to: toMonth })
    : t('card.footprint.monthsAcross', { fromYear, from: fromMonth, toYear, to: toMonth });
}

export function FootprintPage() {
  const [range, setRange] = useState<Range>('all');
  const [layout, setLayout] = useState<Layout>('grid');
  const [size, setSize] = useCardSize();
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(new Set());
  const [picking, setPicking] = useState(false);

  const cooks = useQuery({ queryKey: ['footprint'], queryFn: listMyPublishedCookRows });
  const versions = useQuery({ queryKey: ['footprint-versions'], queryFn: listMyVersions });
  const today = todayLocal();
  const starred = new Map((versions.data ?? []).flatMap((v) => (v.starred_cook_id ? [[v.id, v.starred_cook_id] as const] : [])));
  const ready = cooks.data !== undefined && versions.data !== undefined;
  const all = ready ? footprintDishes(cooks.data, starred, range, today) : [];
  const dishes = all.filter((d) => !excluded.has(d.versionId));

  const covers = useQuery({
    queryKey: ['footprint-covers', all.map((d) => d.cookId)],
    queryFn: () => listCookCovers(all.map((d) => d.cookId)),
    enabled: all.length > 0,
  });

  // 換版面、尺寸時不重抓照片
  const bitmaps = useRef(new Map<string, Promise<PhotoSource>>());
  const load = (path: string): Promise<PhotoSource> => {
    let hit = bitmaps.current.get(path);
    if (!hit) {
      hit = signPhotoUrls([path]).then((urls) => loadBitmap(urls[path] ?? ''));
      bitmaps.current.set(path, hit);
      hit.catch(() => bitmaps.current.delete(path));
    }
    return hit;
  };

  const title = t('card.footprint.title');
  const date = ready ? dateText(dateLine(range, cooks.data, today)) : '';
  const paths = covers.data;
  const key =
    ready && paths && dishes.length > 0
      ? JSON.stringify([size, layout, date, dishes.map((d) => [d.cookId, d.title, d.firstOn, paths[d.cookId]?.feed_path])])
      : null;
  const rendered = useRendered(key, async () => {
    // 簽名網址一次簽好
    await signPhotoUrls(dishes.flatMap((d) => Object.values(paths![d.cookId] ?? {}) as string[]));
    return drawFootprint({
      size,
      layout,
      dishes,
      title,
      date,
      host: new URL(publicOrigin()).host,
      monthLabel: (month) => t('card.footprint.month', { month }),
      yearLabel: (year) => t('card.footprint.year', { year }),
      load: (dish, cell) => {
        const cover = paths![dish.cookId];
        if (!cover) return Promise.reject(new Error('no photo'));
        return load(cell > THUMB_CELL ? cover.feed_path : cover.thumb_path);
      },
    });
  });

  const loadFailed = cooks.isError || versions.isError || covers.isError;
  const empty = loadFailed
    ? t('card.loadError')
    : ready && all.length === 0
      ? t('card.footprint.empty')
      : ready && dishes.length === 0
        ? t('card.footprint.noneSelected')
        : undefined;

  return (
    <section className="pb-28">
      <TopBar title={t('card.footprint.pageTitle')} />
      {/* 資料還沒到時預覽也顯示「準備中」 */}
      <CardPreview
        rendered={empty === undefined && key === null ? { ...rendered, busy: true } : rendered}
        size={size}
        empty={empty}
        art={empty === t('card.footprint.empty') ? <FootprintsIllustration /> : undefined}
        label={title}
      />
      <div className="mt-4 flex flex-col gap-3">
        <Tabs
          variant="segmented"
          label={t('card.range.label')}
          value={range}
          onChange={setRange}
          items={RANGES.map((id) => ({ id, label: t(`card.range.${id}`) }))}
        />
        <Tabs
          variant="segmented"
          label={t('card.layout.label')}
          value={layout}
          onChange={setLayout}
          items={[
            { id: 'grid', label: t('card.layout.grid') },
            { id: 'timeline', label: t('card.layout.timeline') },
          ]}
        />
        <SizeTabs value={size} onChange={setSize} />
        {all.length > 0 && (
          <ListGroup>
            <ListRow chevron icon="select" label={t('card.pick')} onClick={() => setPicking(true)} />
          </ListGroup>
        )}
      </div>
      <ShareBar
        blob={empty === undefined ? rendered.blob : null}
        filename="tsu-siann-footprint.jpg"
        onShared={(result) => track('footprint.shared', { range, layout, size, result })}
      />
      {picking && (
        <PickSheet
          dishes={all}
          covers={covers.data ?? {}}
          excluded={excluded}
          onDone={setExcluded}
          onClose={() => setPicking(false)}
        />
      )}
    </section>
  );
}

// 「選菜」：拿掉不想放的；按「完成」才套用。只動這個範圍列出來的菜，別的範圍拿掉的照舊
function PickSheet({
  dishes,
  covers,
  excluded,
  onDone,
  onClose,
}: {
  dishes: FootprintDish[];
  covers: Record<string, CoverPaths>;
  excluded: ReadonlySet<string>;
  onDone: (next: ReadonlySet<string>) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState(excluded);
  const urls = usePhotoUrls(dishes.flatMap((d) => (covers[d.cookId] ? [covers[d.cookId]!.thumb_path] : [])));
  return (
    <Sheet
      label={t('card.pick')}
      onClose={onClose}
      size="tall"
      footer={(close) => (
        <Button
          className="w-full"
          onClick={() => {
            onDone(draft);
            close();
          }}
        >
          {t('card.pick.done')}
        </Button>
      )}
    >
      <h2 className="m-0 text-card-title font-bold">{t('card.pick')}</h2>
      <ul className="m-0 flex list-none flex-col p-0">
        {dishes.map((d) => {
          const url = covers[d.cookId] ? urls.data?.[covers[d.cookId]!.thumb_path] : undefined;
          return (
            <li key={d.versionId}>
              <CheckRow
                boxStart
                leading={
                  <span className="block size-12 shrink-0 overflow-hidden rounded-tag bg-surface-2">
                    {url && <SeenImg src={url} alt="" className="size-full object-cover" />}
                  </span>
                }
                label={d.title}
                checked={!draft.has(d.versionId)}
                onChange={(on) =>
                  setDraft((prev) => {
                    const next = new Set(prev);
                    if (on) next.delete(d.versionId);
                    else next.add(d.versionId);
                    return next;
                  })
                }
              />
            </li>
          );
        })}
      </ul>
    </Sheet>
  );
}
