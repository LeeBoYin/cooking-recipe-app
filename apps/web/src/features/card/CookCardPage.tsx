// 9c 做成圖卡：自己的一筆紀錄做成一張圖（照片、菜名、副標題、日期、心得）。不放反應、留言與接著誰做。
import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useParams } from 'react-router';
import { getCook, getCookPhotos } from '../../data/cooks.ts';
import { signPhotoUrls } from '../../data/photos.ts';
import { publicOrigin } from '../../data/publicOrigin.ts';
import { useMyIdentity } from '../../data/hooks.ts';
import { track } from '../../data/track.ts';
import { t } from '../../i18n/index.ts';
import { Checkbox } from '../../ui/Checkbox.tsx';
import { ListGroup, ListRow } from '../../ui/ListGroup.tsx';
import { ClocheIllustration } from '../shell/illustrations/index.tsx';
import { TopBar } from '../shell/SubPage.tsx';
import { CardPreview, ShareBar, SizeTabs, useCardSize, useRendered } from './CardParts.tsx';
import { drawCookCard, loadBitmap, type PhotoSource } from './draw.ts';
import { MAX_CARD_PHOTOS, cardBody } from './model.ts';
import { PhotoPickSheet } from './PhotoPickSheet.tsx';

export function CookCardPage() {
  const { id = '' } = useParams();
  const identity = useMyIdentity();
  const cookQuery = useQuery({ queryKey: ['cook', id], queryFn: () => getCook(id), enabled: id !== '' });
  const photos = useQuery({ queryKey: ['cook-photos', id], queryFn: () => getCookPhotos(id), enabled: id !== '' });
  const [size, setSize] = useCardSize();
  const [withBody, setWithBody] = useState(true);
  // 自己挑的照片（依順序，第一張是大圖）；null 是還沒挑、照自動的規則
  const [picked, setPicked] = useState<string[] | null>(null);
  const [picking, setPicking] = useState(false);

  const cook = cookQuery.data;
  // 只能做自己已發佈、沒刪除的紀錄
  const mine = !!cook && cook.status === 'published' && !cook.deleted_at && !cook.purged_at && cook.user_id === identity.data?.user_id;
  const gone = (cookQuery.isSuccess && identity.isSuccess && !mine) || (photos.isSuccess && photos.data.length === 0);
  const all = photos.data ?? [];
  const chosen = picked?.flatMap((photoId) => all.filter((p) => p.id === photoId)) ?? [];
  const isPicked = chosen.length > 0;
  // 限時動態的大圖放得比 1080px 大，用原圖那一份
  const paths = (isPicked ? chosen : all.slice(0, MAX_CARD_PHOTOS)).map((p, i) => (size === 'story' && i === 0 ? p.storage_path : p.feed_path));
  const body = cardBody(cook?.body ?? null);
  const shownBody = withBody ? body : '';
  const date = cook ? formatDay(cook.cooked_on) : '';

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
  // 每一版成品實際放了幾張
  const counts = useRef(new Map<string, number>());
  const key = mine && paths.length > 0 ? JSON.stringify([size, cook.title, cook.subtitle, date, shownBody, isPicked, paths]) : null;
  const rendered = useRendered(key, async () => {
    const card = await drawCookCard({
      size,
      title: cook!.title,
      subtitle: cook!.subtitle ?? '',
      date,
      body: shownBody,
      host: new URL(publicOrigin()).host,
      photos: paths.length,
      picked: isPicked,
      load: async (count) => {
        // 簽名網址一次簽好
        await signPhotoUrls(paths.slice(0, count));
        return Promise.all(paths.slice(0, count).map(load));
      },
    });
    counts.current.set(key!, card.count);
    return card.blob;
  });
  // 「選照片」打開時勾的是預覽上現在放的那幾張
  const shownIds = (isPicked ? chosen : all.slice(0, (key !== null && counts.current.get(key)) || 1)).map((p) => p.id);

  const empty = cookQuery.isError || photos.isError ? t('card.loadError') : gone ? t('cook.gone') : undefined;

  return (
    <section className="pb-28">
      <TopBar title={t('card.cook.title')} />
      <CardPreview
        rendered={empty === undefined && key === null ? { ...rendered, busy: true } : rendered}
        size={size}
        empty={empty}
        art={empty === t('cook.gone') ? <ClocheIllustration /> : undefined}
        label={cook?.title ?? t('card.cook.title')}
      />
      <div className="mt-4 flex flex-col gap-3">
        <SizeTabs value={size} onChange={setSize} />
        {body !== '' && <Checkbox checked={withBody} onChange={setWithBody} label={t('card.withBody')} />}
        {empty === undefined && all.length > 1 && (
          <ListGroup>
            <ListRow chevron icon="select" label={t('card.photos')} onClick={() => setPicking(true)} />
          </ListGroup>
        )}
      </div>
      {/* 沒寫心得的紀錄，withBody 記成沒放 */}
      <ShareBar
        blob={empty === undefined ? rendered.blob : null}
        filename="tsu-siann-cook.jpg"
        onShared={(result) => track('cook_card.shared', { size, result, withBody: shownBody !== '' })}
      />
      {picking && (
        <PhotoPickSheet
          photos={all}
          initial={shownIds}
          onDone={(next) => {
            // 沒有改就維持原狀（自動的繼續照自動的規則）
            if (next.join() !== shownIds.join()) setPicked(next);
          }}
          onClose={() => setPicking(false)}
        />
      )}
    </section>
  );
}

// 'YYYY-MM-DD' → 2026 年 12 月 3 日（圖卡會傳出去，一律寫年份，不寫今天、昨天）
function formatDay(ymd: string): string {
  const [year = 0, month = 1, day = 1] = ymd.split('-').map(Number);
  return t('card.cook.date', { year, month, day });
}
