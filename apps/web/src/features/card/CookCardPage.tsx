// 9c 做成圖卡：自己的一筆紀錄做成一張圖（代表照、菜名、副標題、日期、心得）。不放反應、留言與接著誰做。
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
import { TopBar } from '../shell/SubPage.tsx';
import { CardPreview, ShareBar, SizeTabs, useCardSize, useRendered } from './CardParts.tsx';
import { drawCookCard, loadBitmap, type PhotoSource } from './draw.ts';
import { cardBody } from './model.ts';

export function CookCardPage() {
  const { id = '' } = useParams();
  const identity = useMyIdentity();
  const cookQuery = useQuery({ queryKey: ['cook', id], queryFn: () => getCook(id), enabled: id !== '' });
  const photos = useQuery({ queryKey: ['cook-photos', id], queryFn: () => getCookPhotos(id), enabled: id !== '' });
  const [size, setSize] = useCardSize();
  const [withBody, setWithBody] = useState(true);

  const cook = cookQuery.data;
  // 只能做自己已發佈、沒刪除的紀錄
  const mine = !!cook && cook.status === 'published' && !cook.deleted_at && !cook.purged_at && cook.user_id === identity.data?.user_id;
  const gone = (cookQuery.isSuccess && identity.isSuccess && !mine) || (photos.isSuccess && photos.data.length === 0);
  const path = photos.data?.[0]?.feed_path;
  const body = cardBody(cook?.body ?? null);
  const shownBody = withBody ? body : '';
  const date = cook ? formatDay(cook.cooked_on) : '';

  const bitmap = useRef<{ path: string; image: Promise<PhotoSource> } | null>(null);
  const key = mine && path ? JSON.stringify([size, cook.title, cook.subtitle, date, shownBody, path]) : null;
  const rendered = useRendered(key, async () => {
    let hit = bitmap.current;
    if (!hit || hit.path !== path) {
      hit = { path: path!, image: signPhotoUrls([path!]).then((urls) => loadBitmap(urls[path!] ?? '')) };
      bitmap.current = hit;
    }
    const image = await hit.image.catch((e: unknown) => {
      bitmap.current = null;
      throw e;
    });
    return drawCookCard({
      size,
      title: cook!.title,
      subtitle: cook!.subtitle ?? '',
      date,
      body: shownBody,
      host: new URL(publicOrigin()).host,
      image,
    });
  });

  const empty = cookQuery.isError || photos.isError ? t('card.loadError') : gone ? t('cook.gone') : undefined;

  return (
    <section className="pb-28">
      <TopBar title={t('card.cook.title')} />
      <CardPreview
        rendered={empty === undefined && key === null ? { ...rendered, busy: true } : rendered}
        size={size}
        empty={empty}
        label={cook?.title ?? t('card.cook.title')}
      />
      <div className="mt-4 flex flex-col gap-3">
        <SizeTabs value={size} onChange={setSize} />
        {body !== '' && <Checkbox checked={withBody} onChange={setWithBody} label={t('card.withBody')} />}
      </div>
      {/* 沒寫心得的紀錄，withBody 記成沒放 */}
      <ShareBar
        blob={empty === undefined ? rendered.blob : null}
        filename="tsu-siann-cook.jpg"
        onShared={(result) => track('cook_card.shared', { size, result, withBody: shownBody !== '' })}
      />
    </section>
  );
}

// 'YYYY-MM-DD' → 2026 年 12 月 3 日（圖卡會傳出去，一律寫年份，不寫今天、昨天）
function formatDay(ymd: string): string {
  const [year = 0, month = 1, day = 1] = ymd.split('-').map(Number);
  return t('card.cook.date', { year, month, day });
}
