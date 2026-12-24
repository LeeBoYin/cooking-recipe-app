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
import { useBitmaps, useCardSize, useRendered } from './CardParts.tsx';
import type { HitArea } from './CollageCanvas.tsx';
import { Segmented, type LayoutOption, type Tool } from './CollageControls.tsx';
import { CollageScreen, useCollageUi } from './CollageScreen.tsx';
import { CookPickSheet, SwapSheet } from './CollageSheets.tsx';
import { editableIds, fileFor, swapPhoto } from './collage.ts';
import { drawCookCard } from './draw.ts';
import { MAX_CARD_PHOTOS, cardBody, cardPhotos, layoutForCount, type CardSize, type CookLayout, type Rect } from './model.ts';

export function CookCardPage() {
  const { id = '' } = useParams();
  const identity = useMyIdentity();
  const cookQuery = useQuery({ queryKey: ['cook', id], queryFn: () => getCook(id), enabled: id !== '' });
  const photos = useQuery({ queryKey: ['cook-photos', id], queryFn: () => getCookPhotos(id), enabled: id !== '' });
  const ui = useCollageUi();
  const [size, setSize] = useCardSize();
  const [chosenLayout, setLayout] = useState<CookLayout>('single');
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
  // 只有一張照片時沒有別的版型
  const layout = all.length > 1 ? chosenLayout : 'single';
  const source = cardPhotos(layout, all, picked);
  // 大圖在上、大圖在下會放幾張：兩張時名稱與圖示換成上下、左右
  const many = cardPhotos(layout === 'single' ? 'top' : layout, all, picked).length;
  const body = cardBody(cook?.body ?? null);
  const shownBody = withBody ? body : '';
  const date = cook ? formatDay(cook.cooked_on) : '';
  const ready = mine && all.length > 0;

  const key = ready ? JSON.stringify([size, layout, cook.title, cook.subtitle, date, shownBody, withBody, source.map((p) => p.id)]) : null;
  // 每一版成品的尺寸與放了哪幾張、放在哪
  const drawn = useRef(new WeakMap<Blob, { size: CardSize; photos: { id: string; rect: Rect }[] }>());
  const rendered = useRendered(key, async () => {
    let used: CookPhoto[] = [];
    const card = await drawCookCard({
      size,
      layout,
      title: cook!.title,
      subtitle: cook!.subtitle ?? '',
      date,
      body: shownBody,
      onlyPhoto: !withBody,
      host: new URL(publicOrigin()).host,
      photos: source.length,
      load: async (boxes) => {
        used = source.slice(0, boxes.length);
        const paths = used.map((p, i) => fileFor({ thumb: p.thumb_path, feed: p.feed_path, full: p.storage_path, width: p.width, height: p.height }, boxes[i]!));
        // 簽名網址一次簽好
        await signPhotoUrls(paths);
        return Promise.all(paths.map(load));
      },
    });
    drawn.current.set(card.blob, { size, photos: card.boxes.map((rect, i) => ({ id: used[i]!.id, rect })) });
    return card.blob;
  });
  const shown = rendered.shown ? drawn.current.get(rendered.shown) : undefined;
  // 圖上現在放的那幾張
  const shownIds = shown?.photos.map((p) => p.id) ?? source.map((p) => p.id);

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

  const two = many === 2;
  const layouts: LayoutOption<CookLayout>[] =
    all.length > 1
      ? [
          { id: 'single', label: t('card.layout.single'), icon: 'cardSingle' },
          { id: 'top', label: t(two ? 'card.layout.stack' : 'card.layout.top'), icon: two ? 'cardStack' : 'cardTop' },
          { id: 'bottom', label: t(two ? 'card.layout.side' : 'card.layout.bottom'), icon: two ? 'cardSide' : 'cardBottom' },
        ]
      : [];
  const tools: Tool[] = all.length > 1 ? [{ icon: 'photoPick', label: t('card.photos'), onClick: () => setPicking(true) }] : [];
  // 挑了新的一批：版型跟著張數走
  const pick = (ids: string[]) => {
    setPicked(ids);
    setLayout(layoutForCount(layout, ids.length));
  };
  // 換照片、拿掉時改的清單：「一張」只顯示第一張，其他挑過的要留著
  const editing = () => editableIds(picked && { ids: picked }, source);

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
              // 沒寫心得的紀錄沒有這個切換
              toggle:
                body === '' ? undefined : (
                  <Segmented
                    label={t('card.body.label')}
                    options={[
                      { id: 'with', label: t('card.body.with'), icon: 'withText' },
                      { id: 'only', label: t('card.body.only'), icon: 'onlyPhoto' },
                    ]}
                    value={withBody ? 'with' : 'only'}
                    onSelect={(next) => setWithBody(next === 'with')}
                  />
                ),
              onLayout: (next) => {
                if (next === layout) return;
                setLayout(next);
                ui.announce(layouts.find((l) => l.id === next)!.label);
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
            if (next.join() !== shownIds.join()) pick(next);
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
            if (next !== swapping.current) setPicked(swapPhoto(editing(), swapping.current, next));
          }}
          onRemove={() => pick(editing().filter((photoId) => photoId !== swapping.current))}
          onClose={() => setSwapping(null)}
        />
      )}
    </CollageScreen>
  );
}

// 'YYYY-MM-DD' → 2026 年 12 月 3 日（圖卡會傳出去，一律寫年份，不寫今天、昨天）
function formatDay(ymd: string): string {
  const [year = 0, month = 1, day = 1] = ymd.split('-').map(Number);
  return t('card.cook.date', { year, month, day });
}
