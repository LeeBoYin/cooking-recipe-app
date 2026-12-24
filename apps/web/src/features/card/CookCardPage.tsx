// 9c 做成圖卡（02 L〈料理足跡與紀錄圖卡〉）：自己的一筆紀錄做成一張圖（照片、菜名、副標題、日期、心得）。
// 不放反應、留言與接著誰做。畫面和「拼一張」同一套（CollageScreen）。
import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useParams } from 'react-router';
import { getCook, getCookPhotos, type CookPhoto } from '../../data/cooks.ts';
import { signPhotoUrls } from '../../data/photos.ts';
import { publicOrigin } from '../../data/publicOrigin.ts';
import { useMyIdentity } from '../../data/hooks.ts';
import { track } from '../../data/track.ts';
import { t } from '../../i18n/index.ts';
import { ClocheIllustration } from '../shell/illustrations/index.tsx';
import { arrangeHint, useArrangement, useBitmaps, useCardSize, useRendered } from './CardParts.tsx';
import type { HitArea } from './CollageCanvas.tsx';
import type { LayoutOption, Tool } from './CollageControls.tsx';
import { CollageScreen, useCollageUi } from './CollageScreen.tsx';
import { CookPickSheet, SwapSheet } from './CollageSheets.tsx';
import { fileFor, swapPhoto, type CollagePhoto } from './collage.ts';
import { drawCookCard, type CookLayout } from './draw.ts';
import { MAX_CARD_PHOTOS, cardBody, type CardSize, type Rect } from './model.ts';
import { HOME } from './view.ts';

// 一張、兩張以上：只有一種、兩種排法
const arrangements = (count: number) => (count > 1 ? 2 : 1);

export function CookCardPage() {
  const { id = '' } = useParams();
  const identity = useMyIdentity();
  const cookQuery = useQuery({ queryKey: ['cook', id], queryFn: () => getCook(id), enabled: id !== '' });
  const photos = useQuery({ queryKey: ['cook-photos', id], queryFn: () => getCookPhotos(id), enabled: id !== '' });
  const ui = useCollageUi();
  const [size, setSize] = useCardSize();
  const [layout, setLayout] = useState<CookLayout>('classic');
  const [withBody, setWithBody] = useState(true);
  // 自己挑的照片（依順序，第一張是大圖）；null 是還沒挑、照自動的規則。離開頁面就回到自動
  const [picked, setPicked] = useState<string[] | null>(null);
  const [picking, setPicking] = useState(false);
  // 「換照片」面板打開時記下整份，換掉後那張就不在圖上了
  const [swapping, setSwapping] = useState<{ current: string; shown: string[] } | null>(null);
  const load = useBitmaps();

  const cook = cookQuery.data;
  // 只能做自己已發佈、沒刪除的紀錄
  const mine = !!cook && cook.status === 'published' && !cook.deleted_at && !cook.purged_at && cook.user_id === identity.data?.user_id;
  const gone = (cookQuery.isSuccess && identity.isSuccess && !mine) || (photos.isSuccess && photos.data.length === 0);
  const all = photos.data ?? [];
  const chosen = picked?.flatMap((photoId) => all.filter((p) => p.id === photoId)) ?? [];
  const isPicked = chosen.length > 0;
  const source = isPicked ? chosen : all;
  const body = cardBody(cook?.body ?? null);
  const shownBody = withBody ? body : '';
  const date = cook ? formatDay(cook.cooked_on) : '';
  const ready = mine && all.length > 0;

  // 自動放幾張：滿版只放代表照；圖文看尺寸與心得長短，做好圖才知道
  const autoCounts = useRef(new Map<string, number>());
  const autoKey = (l: CookLayout, s: CardSize) => JSON.stringify([l, s, shownBody !== '']);
  const countFor = (l: CookLayout, s: CardSize) =>
    isPicked ? chosen.length : l === 'full' ? 1 : autoCounts.current.get(autoKey(l, s));
  const count = ready ? countFor(layout, size) : undefined;
  const [arrangement, nextArrangement] = useArrangement(`${layout}:${size}`, count);

  const key = ready
    ? JSON.stringify([size, layout, arrangement, cook.title, cook.subtitle, date, shownBody, isPicked, source.map((p) => p.id)])
    : null;
  // 每一版成品的尺寸與放了哪幾張、放在哪
  const drawn = useRef(new WeakMap<Blob, { size: CardSize; photos: { id: string; rect: Rect }[] }>());
  const rendered = useRendered(key, async () => {
    let used: CookPhoto[] = [];
    const card = await drawCookCard({
      size,
      layout,
      arrangement,
      title: cook!.title,
      subtitle: cook!.subtitle ?? '',
      date,
      body: shownBody,
      host: new URL(publicOrigin()).host,
      photos: source.length,
      picked: isPicked,
      load: async (boxes) => {
        used = source.slice(0, boxes.length);
        // 滿版的大圖、限時動態的大圖放得比 1080px 大，用最大的那一份
        const paths = used.map((p, i) =>
          layout === 'full' ? fileFor(asCollage(p), boxes[i]!, 'full') : size === 'story' && i === 0 ? p.storage_path : p.feed_path,
        );
        // 簽名網址一次簽好
        await signPhotoUrls(paths);
        return Promise.all(paths.map(load));
      },
    });
    if (!isPicked) autoCounts.current.set(autoKey(layout, size), card.boxes.length);
    drawn.current.set(card.blob, { size, photos: card.boxes.map((rect, i) => ({ id: used[i]!.id, rect })) });
    return card.blob;
  });
  const shown = rendered.shown ? drawn.current.get(rendered.shown) : undefined;
  // 圖上現在放的那幾張
  const shownIds = shown?.photos.map((p) => p.id) ?? source.slice(0, 1).map((p) => p.id);

  // 只有一張照片時沒有可以換的
  const hits: HitArea[] =
    all.length > 1
      ? (shown?.photos ?? []).map(({ id: photoId, rect }) => ({
          key: photoId,
          rect,
          label: t('card.photos.swap', { n: all.findIndex((p) => p.id === photoId) + 1 }),
          onClick: () => {
            ui.setChoosing(false);
            setSwapping({ current: photoId, shown: shownIds });
          },
        }))
      : [];

  const layouts: LayoutOption<CookLayout>[] = [
    { id: 'classic', label: t('card.layout.classic'), icon: 'layoutClassic' },
    { id: 'full', label: t('card.layout.full'), icon: 'layoutFull' },
  ];
  const tools: Tool[] = [];
  if (all.length > 1) tools.push({ icon: 'photoPick', label: t('card.photos'), onClick: () => setPicking(true) });
  // 沒寫心得的紀錄沒有這顆
  if (body !== '') tools.push({ icon: 'bodyText', label: t('card.withBody'), pressed: withBody, onClick: () => setWithBody(!withBody) });

  const empty = cookQuery.isError || photos.isError ? t('card.loadError') : gone ? t('cook.gone') : undefined;

  return (
    <CollageScreen
      title={t('card.cook.title')}
      ui={ui}
      size={size}
      shownSize={shown?.size}
      rendered={rendered}
      label={cook?.title ?? t('card.cook.title')}
      message={
        empty === undefined ? undefined : (
          <div className="flex flex-col items-center gap-3 text-center">
            {empty === t('cook.gone') && <ClocheIllustration />}
            <p className="m-0 text-caption text-ink-muted">{empty}</p>
          </div>
        )
      }
      hits={hits}
      share={{
        filename: 'tsu-siann-cook.jpg',
        // 沒寫心得的紀錄，withBody 記成沒放
        onShared: (result) => track('cook_card.shared', { size, result, withBody: shownBody !== '', layout }),
      }}
      controls={
        ready && empty === undefined
          ? {
              layouts,
              layout,
              tools,
              onLayout: (next) => {
                if (next === layout) {
                  const total = arrangements(count ?? 1);
                  if (total === 1) return;
                  nextArrangement(total);
                  ui.setView(HOME);
                  return;
                }
                setLayout(next);
                ui.announce(t(`card.layout.${next}`), arrangeHint(arrangements(countFor(next, size) ?? 1)));
              },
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
        <CookPickSheet
          photos={all.map((p) => ({ id: p.id, thumb: p.thumb_path }))}
          max={MAX_CARD_PHOTOS}
          initial={shownIds}
          onDone={(next) => {
            // 沒有改就維持原狀（自動的繼續照自動的規則）
            if (next.join() !== shownIds.join()) setPicked(next);
          }}
          onClose={() => setPicking(false)}
        />
      )}
      {swapping && (
        <SwapSheet
          current={swapping.current}
          choices={[
            ...all.filter((p) => p.id === swapping.current),
            ...all.filter((p) => p.id !== swapping.current),
          ].map((p) => ({ id: p.id, thumb: p.thumb_path, label: t('card.photos.item', { n: all.indexOf(p) + 1 }) }))}
          removable={swapping.shown.length > 1}
          onSwap={(next) => {
            if (next !== swapping.current) setPicked(swapPhoto(swapping.shown, swapping.current, next));
          }}
          onRemove={() => setPicked(swapping.shown.filter((photoId) => photoId !== swapping.current))}
          onClose={() => setSwapping(null)}
        />
      )}
    </CollageScreen>
  );
}

// 挑哪一份檔案的規則和「拼一張」共用（collage.ts 的 fileFor）
const asCollage = (p: CookPhoto): CollagePhoto => ({
  id: p.id,
  cookId: '',
  versionId: '',
  title: '',
  cookedOn: '',
  thumb: p.thumb_path,
  feed: p.feed_path,
  full: p.storage_path,
  width: p.width,
  height: p.height,
});

// 'YYYY-MM-DD' → 2026 年 12 月 3 日（圖卡會傳出去，一律寫年份，不寫今天、昨天）
function formatDay(ymd: string): string {
  const [year = 0, month = 1, day = 1] = ymd.split('-').map(Number);
  return t('card.cook.date', { year, month, day });
}
