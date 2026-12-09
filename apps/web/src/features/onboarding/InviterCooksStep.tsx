import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { newId } from '@zhusha/core';
import { listPublishedCooks, type PublishedCook } from '../../data/cooks.ts';
import { getMyInviter } from '../../data/friends.ts';
import { usePhotoUrls } from '../../data/hooks.ts';
import { track } from '../../data/track.ts';
import { addWish } from '../../data/wishes.ts';
import { t } from '../../i18n/index.ts';
import { Button } from '../../ui/Button.tsx';
import { Sheet } from '../../ui/Sheet.tsx';
import { CookBody } from '../body/CookBody.tsx';
import { useToast } from '../shell/Toast.tsx';
import { SeenImg } from '../../ui/SeenImg.tsx';

const SHOWN = 6;

// ④ 看看邀請你的人做了什麼（12 ④）：邀請者最近幾筆紀錄，代表照排成一排，點開看照片和心得；
// 每一筆都有「想做」（收進想做，來源是那一筆；這裡不問要不要分享，預設不分享）。
// 邀請者沒有紀錄（或不是好友了）就自動跳過：onAutoSkip 不記成已完成。
export function InviterCooksStep({ onDone, onAutoSkip }: { onDone: () => void; onAutoSkip: () => void }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const inviter = useQuery({ queryKey: ['my-inviter'], queryFn: getMyInviter });
  const inviterId = inviter.data?.userId;
  const cooks = useQuery({
    queryKey: ['inviter-cooks', inviterId],
    queryFn: async () => (await listPublishedCooks(inviterId as string)).items.slice(0, SHOWN),
    enabled: !!inviterId,
  });
  const items = cooks.data ?? [];
  const urls = usePhotoUrls(items.flatMap((i) => (i.thumb_path ? [i.thumb_path] : [])));
  const [open, setOpen] = useState<PublishedCook | null>(null);
  const [wished, setWished] = useState<ReadonlySet<string>>(new Set());

  // 沒有邀請者、沒有紀錄，或讀取失敗：直接往下，不卡住新朋友
  const skip = inviter.isError || cooks.isError || (inviter.isSuccess && !inviter.data) || (cooks.isSuccess && items.length === 0);
  useEffect(() => {
    if (skip) onAutoSkip();
  }, [skip, onAutoSkip]);

  if (skip || !inviter.data || !cooks.data) return null;

  const wish = async (cook: PublishedCook['cook']) => {
    try {
      await addWish({ id: newId(), title: cook.title, sourceCookId: cook.id });
      track('wish.add', { entry: 'friend_cook', shared: false });
      setWished((s) => new Set(s).add(cook.id));
      void queryClient.invalidateQueries({ queryKey: ['wishes'] });
      toast(t('onboarding.inviter.wished'));
    } catch {
      toast(t('onboarding.inviter.wishFailed'));
    }
  };

  return (
    <div className="flex flex-1 flex-col gap-4">
      <h1 className="m-0 pt-4 text-title leading-[1.4]">{t('onboarding.inviter.title', { name: inviter.data.displayName })}</h1>
      <p className="m-0 text-list leading-relaxed text-ink-muted">{t('onboarding.inviter.body')}</p>
      <ul className="m-0 grid list-none grid-cols-3 gap-1 p-0">
        {items.map((item) => {
          const url = item.thumb_path ? urls.data?.[item.thumb_path] : undefined;
          return (
            <li key={item.cook.id}>
              <button
                type="button"
                aria-label={item.cook.title}
                onClick={() => setOpen(item)}
                className="relative block aspect-square w-full overflow-hidden rounded-tag border-0 bg-surface p-0"
              >
                {url ? (
                  <SeenImg lazy={false} src={url} alt="" className="size-full object-cover" />
                ) : (
                  <span className="grid size-full place-items-center px-1 text-small text-ink-muted">{item.cook.title}</span>
                )}
                {wished.has(item.cook.id) && (
                  <span className="absolute right-1 bottom-1 rounded-tag bg-bg px-1.5 text-small text-ink">
                    {t('onboarding.inviter.wished')}
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
      <div className="mt-auto flex flex-col gap-1">
        <button type="button" onClick={onDone} className="h-12 rounded-full border-0 bg-brand font-[inherit] text-body font-bold text-on-brand">
          {t('onboarding.inviter.next')}
        </button>
      </div>
      {open && (
        <Sheet label={open.cook.title} onClose={() => setOpen(null)}>
          <CookPreview item={open} wished={wished.has(open.cook.id)} onWish={() => void wish(open.cook)} />
        </Sheet>
      )}
    </div>
  );
}

function CookPreview({ item, wished, onWish }: { item: PublishedCook; wished: boolean; onWish: () => void }) {
  const urls = usePhotoUrls(item.photos.map((p) => p.feed_path));
  return (
    <div className="flex flex-col gap-3">
      {item.photos.length > 0 && (
        <div className="-mx-4 flex snap-x snap-mandatory overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {item.photos.map((p) => (
            <div key={p.feed_path} className="aspect-[4/5] w-full min-w-full snap-center bg-surface">
              {urls.data?.[p.feed_path] && <SeenImg lazy={false} src={urls.data[p.feed_path]} alt="" className="size-full object-cover" />}
            </div>
          ))}
        </div>
      )}
      <h2 className="m-0 text-[22px] leading-tight font-bold">{item.cook.title}</h2>
      {item.cook.subtitle && <p className="m-0 text-small text-ink-muted break-words">{item.cook.subtitle}</p>}
      <CookBody body={item.cook.body} className="text-body" />
      <Button disabled={wished} onClick={onWish}>
        {t(wished ? 'onboarding.inviter.wished' : 'onboarding.inviter.wish')}
      </Button>
    </div>
  );
}
