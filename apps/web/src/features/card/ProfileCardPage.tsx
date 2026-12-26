// 9d 個人圖卡（02 L〈個人圖卡〉）：名字、好友代號和做過的菜做成一張圖，請朋友來加好友。畫面和「拼一張」同一套（CollageScreen）。
import '../../i18n/inner.ts'; // 要在最前面：文字先補上
import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { listMyVersions } from '../../data/cooks.ts';
import { listCookPhotoRows, listMyPublishedCookRows } from '../../data/footprint.ts';
import { getMyFriendCode } from '../../data/friends.ts';
import { useAvatar, useMyIdentity } from '../../data/hooks.ts';
import { signPhotoUrls } from '../../data/photos.ts';
import { publicOrigin } from '../../data/publicOrigin.ts';
import { track } from '../../data/track.ts';
import { t } from '../../i18n/index.ts';
import { FRIEND_CODE_KEY } from '../friends/queries.ts';
import { todayLocal } from '../uses/model.ts';
import { arrangeHint, useArrangement, useBitmaps, useCardSize, useRendered } from './CardParts.tsx';
import type { HitArea } from './CollageCanvas.tsx';
import type { LayoutOption } from './CollageControls.tsx';
import { CollageScreen, useCollageUi } from './CollageScreen.tsx';
import { PickSheet, SwapSheet } from './CollageSheets.tsx';
import { arrangementCount, collagePhotos, editableIds, swapChoices, swapPhoto, type CollagePhoto } from './collage.ts';
import { drawProfileCard } from './drawProfile.ts';
import type { CardSize, Rect } from './model.ts';
import { PROFILE_MAX, profileContent, type ProfileStyle } from './profile.ts';
import { HOME } from './view.ts';

const STYLE_ICONS: Record<ProfileStyle, LayoutOption<ProfileStyle>['icon']> = {
  photos: 'layoutMosaic',
  code: 'idCard',
  menu: 'layoutMenu',
};
// 「左下角可以換款式」看過幾次（記在手機）；換過款式就記成看夠了
const HINT_KEY = 'card.profile.hint';
const HINT_TIMES = 3;

export function ProfileCardPage() {
  const ui = useCollageUi();
  const [style, setStyle] = useState<ProfileStyle>('photos');
  const [size, setSize] = useCardSize();
  // 自己挑的照片，三種款式共用；null 是自動。離開頁面就回到自動
  const [manual, setManual] = useState<string[] | null>(null);
  const [picking, setPicking] = useState(false);
  const [swapping, setSwapping] = useState<{ current: CollagePhoto; choices: CollagePhoto[]; removable: boolean } | null>(null);
  const load = useBitmaps();

  const identity = useMyIdentity();
  const avatar = useAvatar(identity.data?.user_id);
  const code = useQuery({ queryKey: FRIEND_CODE_KEY, queryFn: getMyFriendCode });
  const cooks = useQuery({ queryKey: ['footprint'], queryFn: listMyPublishedCookRows });
  const versions = useQuery({ queryKey: ['footprint-versions'], queryFn: listMyVersions });
  const cookIds = cooks.data?.map((c) => c.id) ?? [];
  const photoRows = useQuery({
    queryKey: ['footprint-photos', cookIds],
    queryFn: () => listCookPhotoRows(cookIds),
    enabled: cookIds.length > 0,
  });

  const loaded = cooks.data !== undefined && versions.data !== undefined && (photoRows.data !== undefined || cookIds.length === 0);
  const photos = loaded ? collagePhotos(cooks.data, photoRows.data ?? []) : [];
  const starred = new Map((versions.data ?? []).flatMap((v) => (v.starred_cook_id ? [[v.id, v.starred_cook_id] as const] : [])));
  const privateCooks = new Set((cooks.data ?? []).filter((c) => c.visibility !== 'friends').map((c) => c.id));
  const content = profileContent(style, photos, privateCooks, manual, starred);
  const { picked, shown: placed, dishes } = content;
  const [arrangement, nextArrangement] = useArrangement(`${content.style}:${size}`, placed.length || undefined);

  const name = identity.data?.display_name ?? '';
  const face = avatar.data?.thumb_path ?? null;
  // 大頭貼讀不到就畫名字的第一個字，不擋做圖
  const ready = loaded && identity.data !== undefined && code.data !== undefined && !avatar.isPending;
  const title = content.style === 'code' ? name : t(`card.profile.title.${content.style}`, { name });
  const key = ready
    ? JSON.stringify([size, content.style, arrangement, title, code.data, face, placed.map((p) => [p.id, p.title]), content.style === 'menu' && dishes])
    : null;
  const drawn = useRef(new WeakMap<Blob, { size: CardSize; photos: { id: string; rect: Rect }[] }>());
  const rendered = useRendered(key, async () => {
    // 簽名網址一次簽好
    await signPhotoUrls([...placed.flatMap((p) => [p.thumb, p.feed, p.full]), ...(face ? [face] : [])]);
    const card = await drawProfileCard({
      style: content.style,
      size,
      arrangement,
      name,
      title,
      code: code.data!,
      shown: placed,
      dishes,
      codeLabel: t('card.profile.codeLabel'),
      invite: t('card.profile.invite'),
      how: [t('card.profile.how.member'), t('card.profile.how.newcomer')],
      host: new URL(publicOrigin()).host,
      avatar: () => (face ? load(face).catch(() => null) : Promise.resolve(null)),
      load,
    });
    drawn.current.set(card.blob, { size, photos: card.photos });
    return card.blob;
  });
  const shown = rendered.shown ? drawn.current.get(rendered.shown) : undefined;

  const canChoose = content.available.length > 1;
  const hinted = useRef(false);
  const showHint = shown !== undefined && canChoose;
  useEffect(() => {
    if (!showHint || hinted.current) return;
    hinted.current = true;
    const seen = Number(localStorage.getItem(HINT_KEY) ?? 0);
    if (seen >= HINT_TIMES) return;
    localStorage.setItem(HINT_KEY, String(seen + 1));
    ui.show(t('card.profile.hint'), 3000);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showHint]);

  const byId = new Map(placed.map((p) => [p.id, p]));
  const hits: HitArea[] = (shown?.photos ?? []).flatMap(({ id, rect }) => {
    const photo = byId.get(id);
    if (!photo) return [];
    return [
      {
        key: id,
        rect,
        label: t('card.collage.swapPhoto', { dish: photo.title }),
        onClick: () => {
          ui.setFlash(null);
          ui.setChoosing(false);
          setSwapping({ current: photo, choices: swapChoices(photo, photos, { unit: null, placed }), removable: picked.length > 1 });
        },
      },
    ];
  });

  const chooseStyle = (next: ProfileStyle) => {
    localStorage.setItem(HINT_KEY, String(HINT_TIMES));
    const count = profileContent(next, photos, privateCooks, manual, starred).shown.length;
    // 只有「照片」有別的排法，和「拼一張」的大小拼相同
    const total = next === 'photos' ? arrangementCount('mosaic', count, size) : 1;
    if (next === content.style) {
      if (total === 1) return;
      nextArrangement(total);
      ui.setView(HOME);
      return;
    }
    setStyle(next);
    ui.announce(t(`card.profile.style.${next}`), arrangeHint(total));
  };

  const ids = () => editableIds(manual === null ? null : { ids: manual }, picked);
  const failed = [identity, code, cooks, versions, photoRows].some((q) => q.isError && q.data === undefined);
  const max = PROFILE_MAX[content.style];

  return (
    <CollageScreen
      title={t('card.profile.pageTitle')}
      ui={ui}
      size={size}
      shownSize={shown?.size}
      rendered={rendered}
      label={t('card.profile.pageTitle')}
      message={
        failed ? (
          <p role="alert" className="m-0 text-caption text-ink-muted">
            {t('card.loadError')}
          </p>
        ) : undefined
      }
      hits={hits}
      share={{
        filename: 'tsu-siann-me.jpg',
        onShared: (result) => track('profile_card.shared', { style: content.style, size, result }),
      }}
      controls={
        ready && !failed
          ? {
              // 還沒有照片可放時只有代號那款，沒得選
              layouts: canChoose
                ? {
                    options: content.available.map((id) => ({ id, label: t(`card.profile.style.${id}`), icon: STYLE_ICONS[id] })),
                    selected: content.style,
                    onSelect: chooseStyle,
                  }
                : undefined,
              tools: photos.length > 0 ? [{ icon: 'photoPick', label: t('card.photos'), onClick: () => setPicking(true) }] : [],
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
          ranges={[]}
          range="all"
          today={todayLocal()}
          layout="mosaic"
          max={max}
          hint={content.style === 'menu' ? t('card.profile.pickHint.menu', { max }) : undefined}
          starred={starred}
          initial={picked.map((p) => p.id)}
          onDone={(_, next) => {
            // 沒改就維持原狀（自動的繼續照自動的規則）
            if (next.join() !== picked.map((p) => p.id).join()) setManual(next);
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
            if (next !== swapping.current.id) setManual(swapPhoto(ids(), swapping.current.id, next));
          }}
          onRemove={() => setManual(ids().filter((id) => id !== swapping.current.id))}
          onClose={() => setSwapping(null)}
        />
      )}
    </CollageScreen>
  );
}
