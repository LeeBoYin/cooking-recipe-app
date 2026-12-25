import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Navigate, useLocation, useNavigate, useNavigationType, useParams } from 'react-router';
import {
  CookError,
  deleteCook,
  getVersion,
  restoreCook,
  starCook,
  updateCook,
  type PhotoRatio,
  type Cook,
  type Visibility,
} from '../../data/cooks.ts';
import { cookPhotosQueryOptions, cookQueryOptions, cookSourcesQueryOptions, cookUsesQueryOptions, historyQueryOptions } from '../../data/cookQueries.ts';
import { useAvatar, useMyIdentity, usePhotoUrls, useTextLimit } from '../../data/hooks.ts';
import { preloadCardPages } from '../card/cardPages.ts';
import { getPhotoHint, hintToPhotos, photoFrameRatio, photoRatio } from '../../data/photoHints.ts';
import { track } from '../../data/track.ts';
import type { Ancestor } from '../../data/links.ts';
import { t } from '../../i18n/index.ts';
import { useUnsavedEdits } from '../../pwa/unsaved.ts';
import { PhotoDots } from '../../ui/PhotoDots.tsx';
import { scrollToPhoto } from '../../ui/photoDots.ts';
import { cookPlaceKey } from '../../ui/photoPlace.ts';
import { isImageSeen, markImageSeen, seenImageAttrs } from '../../ui/seenImage.ts';
import { usePhotoPlace } from '../../ui/usePhotoPlace.ts';
import { ConfirmDialog } from '../../ui/ConfirmDialog.tsx';
import { Button } from '../../ui/Button.tsx';
import { ListGroup, ListRow } from '../../ui/ListGroup.tsx';
import { Sheet } from '../../ui/Sheet.tsx';
import { Tag } from '../../ui/Tag.tsx';
import { Avatar } from '../me/Avatar.tsx';
import { PersonTap } from '../person/PersonTap.tsx';
import { MultilineInput } from '../../ui/MultilineInput.tsx';
import { CookBody } from '../body/CookBody.tsx';
import { CookOrigin } from '../feed/CookOrigin.tsx';
import { sourceInvalidMessage } from '../uses/errors.ts';
import { fromCookUse, todayLocal, usesInput, type UsedItem } from '../uses/model.ts';
import { UsesBlock } from '../uses/UsesBlock.tsx';
import { UsesSection } from '../uses/UsesSection.tsx';
import { AncestorCard } from '../links/AncestorCard.tsx';
import { PhotoEditor } from '../record/PhotoEditor.tsx';
import { isPhotoEditEntry } from '../record/photoEditNav.ts';
import { TitleBlock } from '../record/TitleBlock.tsx';
import { MAX_PHOTOS } from '../record/model.ts';
import { usePhotos, type PhotoItem } from '../record/usePhotos.ts';
import { Spinner } from '../../ui/Spinner.tsx';
import { PublishProgress, useOutputPool, usePublishProgress } from '../record/publishUi.tsx';
import { normalizeEdit } from '../../photos/photoEdit.ts';
import { nearestRatio } from '../../photos/ratio.ts';
import { collectPhotos, isAbort, PhotosNotReady } from '../../photos/publishPhotos.ts';
import { SourcesBlock } from '../record/SourcesBlock.tsx';
import { VisibilitySheet } from '../record/VisibilitySheet.tsx';
import { SocialSection } from '../social/SocialSection.tsx';
import { Icon } from '../shell/Icon.tsx';
import { EmptyState } from '../shell/EmptyState.tsx';
import { ClocheIllustration } from '../shell/illustrations/index.tsx';
import { TopBar } from '../shell/SubPage.tsx';
import { PinchZoomImage } from '../../ui/PinchZoomImage.tsx';
import { CookSkeleton } from '../../ui/Skeleton.tsx';
import { useToast } from '../shell/Toast.tsx';
import { clearSharePreview, shareLinkQueryOptions, stopPublicShare } from '../../data/publicShare.ts';
import { remakeSharePreview } from '../../share/previewImage.ts';
import { useShareCook } from '../../share/useShareCook.ts';
import { ShareSheet, useCopyPublicLink } from '../publicShare/ShareSheet.tsx';
import { startAgain } from './HistoryPage.tsx';
import { cookOrdinal, dayLabel } from './model.ts';

const FIELD = 'w-full rounded-full border border-solid border-line bg-surface px-3 text-body text-ink font-[inherit] placeholder:text-ink-muted';

// 2 自己的一筆紀錄：滿版照片輪播、完整的做法和心得、祖先卡片。
// 「選項」開面板：標星、分享、編輯、刪除；菜名右邊「又做了一次」。草稿不在這裡看，轉到發紀錄的畫面。
export function OwnCookPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const toast = useToast();
  const identity = useMyIdentity();
  const avatar = useAvatar(identity.data?.user_id);
  const cookQuery = useQuery(cookQueryOptions(id));
  const cook = cookQuery.data;
  // 頂端列的「做成圖卡」：程式先在背景下載
  useEffect(preloadCardPages, []);
  const versionId = cook?.version_id ?? '';
  const photos = useCookPhotos(id);
  const sources = useQuery({ ...cookSourcesQueryOptions(id), enabled: !!cook });
  const uses = useQuery({ ...cookUsesQueryOptions(id), enabled: !!cook });
  const history = useQuery(historyQueryOptions(versionId));
  const version = useQuery({ queryKey: ['version', versionId], queryFn: () => getVersion(versionId), enabled: versionId !== '' });
  const [menu, setMenu] = useState(false);
  const [editing, setEditing] = useState(false);
  // 已經在這一頁、又從推播打開：離開編輯，看得到留言。
  // 編輯照片的全螢幕畫面會推一筆同一頁的瀏覽紀錄（手機的返回等於取消，見 PhotoEditScreen）：推上去與退回來都不算離開編輯
  const { key: locationKey, state: locationState } = useLocation();
  const navigationType = useNavigationType();
  const photoEditEntry = useRef(false);
  useEffect(() => {
    const was = photoEditEntry.current;
    photoEditEntry.current = isPhotoEditEntry(locationState);
    if (navigationType !== 'REPLACE' && (photoEditEntry.current || was)) return;
    setEditing(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locationKey]);
  const shareCook = useShareCook(cook);
  // 公開分享（02 L）：share＝分享面板、manage＝點「公開中」那一行、stop＝停止公開的確認
  const [shareSheet, setShareSheet] = useState<'share' | 'manage' | 'stop' | null>(null);
  const shareLink = useQuery({ ...shareLinkQueryOptions(id), enabled: cook?.status === 'published' });
  const copyPublicLink = useCopyPublicLink();
  // 公開中但沒有自己的預覽圖（換了代表照、上次沒傳成）：補做一張。失敗就先用預設的分享圖，下次打開再試
  const myId = identity.data?.user_id;
  const previewMissing = shareLink.data && !shareLink.data.ogImageId ? shareLink.data : null;
  useEffect(() => {
    if (!previewMissing || !myId) return;
    void remakeSharePreview(id, myId).then(
      () => queryClient.invalidateQueries({ queryKey: ['share-link', id] }),
      () => undefined,
    );
  }, [previewMissing, myId, id, queryClient]);

  const invalidate = () => {
    for (const key of [['cook', id], ['cook-photos', id], ['post-card'], ['cook-extras', id], ['cook-origin', id], ['cook-sources', id], ['cook-uses', id], ['history', versionId], ['version', versionId], ['my-dishes'], ['published-cooks'], ['share-link', id]]) {
      void queryClient.invalidateQueries({ queryKey: key });
    }
  };

  if (cookQuery.isError) return <p role="alert" className="m-0 pt-24 text-center text-caption text-error">{t('cook.loadError')}</p>;
  if (cookQuery.isPending) return <CookLoading />;
  if (!cook || cook.deleted_at || cook.purged_at) {
    return (
      <section className="pb-8">
        <TopBar />
        <EmptyState illustration={<ClocheIllustration />} body={t('cook.gone')} />
      </section>
    );
  }
  if (cook.status === 'draft') return <Navigate to={`/record/${id}`} replace />;

  const name = identity.data?.display_name ?? '';
  const starred = version.data?.starred_cook_id === id;
  const ordinal = history.data ? cookOrdinal(history.data, id) : null;
  const when = ordinal ? t('cook.when', { day: dayLabel(cook.cooked_on), n: ordinal }) : t('cook.whenOnly', { day: dayLabel(cook.cooked_on) });

  if (editing) {
    return (
      <EditView
        cook={cook}
        isPublic={!!shareLink.data}
        initialSources={(sources.data ?? []).flatMap((s) => (s.ancestors ? [s.ancestors] : []))}
        sourcesReady={sources.isSuccess && uses.isSuccess}
        initialUses={(uses.data ?? []).filter((u) => u.direction === 'uses').map(fromCookUse)}
        onClose={() => setEditing(false)}
        onSaved={() => {
          invalidate();
          setEditing(false);
          toast(t('cook.edit.saved'));
        }}
      />
    );
  }

  const toggleStar = async () => {
    try {
      await starCook(versionId, starred ? null : id);
      if (!starred) track('cook.starred');
      invalidate();
      toast(t(starred ? 'cook.unstarred.toast' : 'cook.starred.toast'));
    } catch {
      toast(t('cook.starFailed'));
    }
  };

  const remove = async () => {
    try {
      await deleteCook(id);
      track('cook.deleted');
      invalidate();
      void navigate(`/history/${versionId}`, { replace: true });
      toast(t('cook.deleted'), {
        action: {
          label: t('cook.restore'),
          onClick: () => {
            restoreCook(id).then(
              () => {
                track('cook.restored');
                invalidate();
                toast(t('cook.restored'));
              },
              () => toast(t('cook.restoreFailed')),
            );
          },
        },
      });
    } catch {
      toast(t('cook.deleteFailed'));
    }
  };

  return (
    <section className="pb-8">
      <TopBar className=""
        title={name ? t('cook.title', { name, dish: cook.title }) : cook.title}
        right={
          <>
            <button
              type="button"
              aria-label={t('publicShare.title')}
              onClick={() => setShareSheet('share')}
              className="grid size-11 shrink-0 place-items-center border-0 bg-transparent p-0 text-ink"
            >
              <Icon name="share" size={22} />
            </button>
            <button
              type="button"
              aria-label={t('cook.more')}
              onClick={() => setMenu(true)}
              className="grid size-11 shrink-0 place-items-center border-0 bg-transparent p-0 text-ink"
            >
              <Icon name="more" size={22} />
            </button>
          </>
        }
      />
      <Carousel cookId={id} photos={photos} />
      <div className="mt-3 flex h-9 items-center gap-2.5">
        <PersonTap userId={identity.data?.user_id} name={name} label={name || undefined} className="flex shrink-0 rounded-full">
          <Avatar photo={avatar.data} name={name || '?'} size={36} />
        </PersonTap>
        <div className="flex min-w-0 flex-1 flex-col items-start">
          <PersonTap userId={identity.data?.user_id} name={name} className="flex max-w-full">
            <b className="truncate text-list">{name}</b>
          </PersonTap>
          <span className="text-small text-ink-muted">{when}</span>
        </div>
        {starred && (
          <span className="flex items-center gap-1 text-small font-bold text-brand-text">
            <Icon name="star" size={16} className="fill-current" />
            {t('cook.starred')}
          </span>
        )}
      </div>
      {shareLink.data && (
        <button
          type="button"
          onClick={() => setShareSheet('manage')}
          className="mt-1 flex min-h-11 items-center gap-1.5 self-start border-0 bg-transparent p-0 font-[inherit] text-small text-ink-muted"
        >
          <Icon name="link" size={16} />
          {t('publicShare.line')}
        </button>
      )}
      {/* 菜名很長時在左邊換行，按鈕固定在右邊、對齊第一行 */}
      <div className="mt-3 flex items-start gap-3">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <h2 className="m-0 min-w-0 break-words text-[22px] leading-tight font-bold">{cook.title}</h2>
          {cook.visibility === 'private' && <Tag kind="type" icon="lock">{t('common.onlyMeTag')}</Tag>}
        </div>
        <Button variant="outline" className="-mt-0.5 shrink-0" onClick={() => startAgain(navigate, versionId, cook.title)}>
          <Icon name="plus" size={16} />
          {t('history.again')}
        </Button>
      </div>
      {cook.subtitle && <p className="mt-1 mb-0 text-small text-ink-muted break-words">{cook.subtitle}</p>}
      <CookOrigin cookId={id} />
      <CookBody body={cook.body} className="mt-3 text-body" />
      <UsesSection uses={uses.data ?? []} />
      {(sources.data ?? []).some((s) => s.ancestors) && (
        <div className="mt-4 flex flex-col gap-2">
          {(sources.data ?? []).map((s) => s.ancestors && <AncestorCard key={s.id} ancestor={s.ancestors} reference />)}
        </div>
      )}
      {cook.status === 'published' && cook.visibility !== 'private' && (
        <SocialSection postId={cook.id} postKind="cook" postAuthorId={cook.user_id as string} />
      )}
      {menu && (
        <Sheet label={t('cook.more')} onClose={() => setMenu(false)}>
          {(close) => (
            <ListGroup>
              <ListRow icon="star" label={t(starred ? 'cook.unstar' : 'cook.star')} onClick={() => { close(); void toggleStar(); }} />
              {shareLink.data && <ListRow icon="lock" label={t('publicShare.stop')} onClick={() => { close(); setMenu(false); setShareSheet('stop'); }} />}
              <ListRow icon="edit" label={t('cook.edit')} onClick={() => { close(); setMenu(false); setEditing(true); }} />
              <ListRow danger icon="trash" label={t('cook.delete')} onClick={() => { close(); void remove(); }} />
            </ListGroup>
          )}
        </Sheet>
      )}
      {shareSheet === 'share' && cook.user_id && (
        <ShareSheet
          cook={cook}
          userId={cook.user_id}
          authorName={name}
          link={shareLink.data}
          onShareFriends={() => void shareCook()}
          onMakeCard={() => void navigate(`/cooks/${id}/card`)}
          onChanged={() => void queryClient.invalidateQueries({ queryKey: ['share-link', id] })}
          onClose={() => setShareSheet(null)}
        />
      )}
      {shareSheet === 'manage' && shareLink.data && (
        <Sheet label={t('publicShare.manage')} onClose={() => setShareSheet((s) => (s === 'manage' ? null : s))}>
          {(close) => (
            <ListGroup>
              <ListRow icon="link" label={t('publicShare.copyLink')} onClick={() => { void copyPublicLink(shareLink.data!.token); close(); }} />
              <ListRow icon="lock" label={t('publicShare.stop')} onClick={() => { setShareSheet('stop'); }} />
            </ListGroup>
          )}
        </Sheet>
      )}
      {shareSheet === 'stop' && (
        <ConfirmDialog
          title={t('publicShare.stop.title')}
          body={t('publicShare.stop.body')}
          cancelLabel={t('common.cancel')}
          confirmLabel={t('publicShare.stop')}
          onConfirm={(close) => {
            stopPublicShare(id).then(
              () => {
                track('public_share.stopped');
                void queryClient.invalidateQueries({ queryKey: ['share-link', id] });
                toast(t('publicShare.stop.done'));
              },
              () => toast(t('publicShare.stop.failed')),
            );
            close();
          }}
          onClose={() => setShareSheet(null)}
        />
      )}
    </section>
  );
}

// 輪播需要的照片欄位：資料庫的照片列、或動態帶來的暫時資料（只有路徑，長寬比用動態裡量到的）
export interface CarouselPhoto {
  id: string;
  feed_path: string;
  thumb_path: string;
  width?: number;
  height?: number;
}

// 一筆紀錄的照片：資料還沒到時用動態帶來的暫時資料，照片框第一格就畫好
export function useCookPhotos(cookId: string): CarouselPhoto[] {
  const photos = useQuery(cookPhotosQueryOptions(cookId));
  if (photos.data) return photos.data;
  return hintToPhotos(getPhotoHint(cookId));
}

// 滿版照片輪播：框的比例照第一張照片，限制在 4:5～1.91:1；每張照片填滿框、置中裁掉超出的部分（17 第七節）。
// 照片框一開始就照資料庫的長寬留好（還沒有資料時用動態量到的比例），先放 400px 的縮圖模糊顯示，大圖到了再淡入，
// 所以照片晚到也不會把下面的內容往下推。
// 紀錄還在讀的時候：留著返回列，下面是照片與文字的骨架
export function CookLoading() {
  return (
    <section className="pb-28">
      <TopBar className="" />
      <CookSkeleton />
    </section>
  );
}

export function Carousel({ cookId, photos }: { cookId: string; photos: CarouselPhoto[] }) {
  const urls = usePhotoUrls(photos.flatMap((p) => [p.feed_path, p.thumb_path]));
  const { scroller, index, onScroll } = usePhotoPlace<HTMLDivElement>(cookPlaceKey(cookId, useLocation()), photos.map((p) => p.feed_path));
  const first = photos[0];
  if (!first) return null;
  const natural = first.width && first.height ? first.width / first.height : photoRatio(first.feed_path) ?? 1;
  const ratio = photoFrameRatio(natural);
  return (
    <div className="-mx-4">
      <div
        ref={scroller}
        onScroll={onScroll}
        // overflowAnchor：照片順序換了（編輯存好後）由 usePhotoPlace 決定停在哪一張，不讓瀏覽器自己往旁邊捲
        style={{ aspectRatio: ratio, touchAction: 'pan-x pan-y', overflowAnchor: 'none' }}
        className="flex snap-x snap-mandatory overflow-x-auto bg-surface [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {photos.map((p, i) => (
          <CarouselSlide
            key={p.id}
            alt={t('cook.photoOf', { index: i + 1, total: photos.length })}
            src={urls.data?.[p.feed_path]}
            thumb={urls.data?.[p.thumb_path]}
          />
        ))}
      </div>
      <PhotoDots count={photos.length} index={index} onSelect={(i) => scrollToPhoto(scroller.current, i)} />
    </div>
  );
}

// 這次開啟 App 期間載入過的大圖（動態的卡片載過、或頁面從「暫時的頂端」換成完整頁）：
// 不再先放模糊縮圖加淡入，避免照片閃一下
function CarouselSlide({ src, thumb, alt }: { src: string | undefined; thumb: string | undefined; alt: string }) {
  const [loadedNow, setLoadedNow] = useState(false);
  const loaded = loadedNow || isImageSeen(src);
  const onLoaded = () => {
    markImageSeen(src);
    setLoadedNow(true);
  };
  const box = useRef<HTMLDivElement>(null);
  // 圖片在快取裡、onLoad 比掛上去還早時，補查一次
  useEffect(() => {
    if (box.current?.querySelector<HTMLImageElement>('img[data-full]')?.complete) onLoaded();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src]);
  return (
    <div ref={box} className="relative size-full min-w-full snap-center overflow-hidden">
      {thumb && !loaded && <img src={thumb} alt="" aria-hidden draggable={false} className="absolute inset-0 size-full scale-105 object-cover blur-md" />}
      {src && (
        <PinchZoomImage
          data-full=""
          src={src}
          alt={alt}
          {...seenImageAttrs(src, false)}
          onLoad={onLoaded}
          className={`relative size-full object-cover transition-opacity duration-300 ${loaded ? 'opacity-100' : 'opacity-0'}`}
        />
      )}
    </div>
  );
}

// 編輯：照片（加、拿掉、排序）、菜名、做法和心得、日期、誰看得到、參考連結（版本不變，不算改版本）
function EditView({
  cook,
  isPublic,
  initialSources,
  sourcesReady,
  initialUses,
  onClose,
  onSaved,
}: {
  cook: Cook;
  /** 公開分享中：頂端列下面提醒訪客也看得到 */
  isPublic: boolean;
  initialSources: Ancestor[];
  sourcesReady: boolean;
  initialUses: UsedItem[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const bodyMax = useTextLimit('body');
  const [title, setTitle] = useState(cook.title);
  const [subtitle, setSubtitle] = useState(cook.subtitle ?? '');
  const [body, setBody] = useState(cook.body ?? '');
  const [cookedOn, setCookedOn] = useState(cook.cooked_on);
  const [visibility, setVisibility] = useState<Visibility>(cook.visibility as Visibility);
  const [sources, setSources] = useState<Ancestor[]>(initialSources);
  const [uses, setUses] = useState<UsedItem[]>(initialUses);
  const [loadedSources, setLoadedSources] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [busy, setBusy] = useState(false);
  const [leave, setLeave] = useState(false);
  // 整篇照片共用的比例；沒選過的舊紀錄是 null（三段都不選，照片維持原樣）
  const [ratio, setRatio] = useState<PhotoRatio | null>((cook.photo_ratio as PhotoRatio | null) ?? null);
  const ratioChanged = ratio !== ((cook.photo_ratio as PhotoRatio | null) ?? null);
  const { pool } = useOutputPool();
  const saveAbort = useRef<AbortController | null>(null);
  const submitted = useRef(false);

  // 照片：資料庫裡已有的讀回來放進整理照片（只放一次，之後以使用者改的為準）；新加的照片轉檔、上傳，傳完才能儲存
  const photos = usePhotos(cook.id, (kind) =>
    toast(kind === 'overflow' ? t('record.photos.overflow', { max: MAX_PHOTOS }) : t('record.photos.processFailed')),
  );
  const photoRows = useQuery(cookPhotosQueryOptions(cook.id));
  const [photosLoaded, setPhotosLoaded] = useState(false);
  const photosStarted = useRef(false);
  const initialPhotoIds = useRef<string[]>([]);
  useEffect(() => {
    if (!photoRows.isSuccess || photosStarted.current) return;
    photosStarted.current = true;
    initialPhotoIds.current = photoRows.data.map((p) => p.id);
    photos.load(photoRows.data, false).then(
      () => setPhotosLoaded(true),
      () => { photosStarted.current = false; },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [photoRows.isSuccess, photoRows.data]);
  const photoCount = photos.items.length;
  // 發佈後的照片沒有存起來的編輯：這次編輯裡調過裁切的位置才有，按「儲存」才套用
  const photosEdited = photosLoaded && photos.items.some((p) => normalizeEdit(p.edit) !== null);
  const photosChanged = photosLoaded && photos.items.map((p) => p.id).join() !== initialPhotoIds.current.join();
  const progress = usePublishProgress(busy, photos.items, ratio, pool);

  // 沒選過比例的舊紀錄加了照片：整篇統一成最接近現在顯示的那一種（02 H〈照片的比例〉）；只改文字、排序、拿掉照片都不動
  const addPhotos = (files: File[]) => {
    const first = photos.items[0];
    if (ratio === null && first && first.width > 0 && first.height > 0) setRatio(nearestRatio(photoFrameRatio(first.width / first.height)));
    photos.add(files);
  };

  // 參考連結讀回來之後才放進去（只放一次，之後以使用者改的為準）
  useEffect(() => {
    if (sourcesReady && !loadedSources) {
      setSources(initialSources);
      setUses(initialUses);
      setLoadedSources(true);
    }
  }, [sourcesReady, loadedSources, initialSources, initialUses]);

  // 有沒有改過：沒存就離開時先確認
  const dirty =
    photosChanged ||
    photosEdited ||
    ratioChanged ||
    title.trim() !== cook.title ||
    (subtitle.trim() === '' ? null : subtitle) !== (cook.subtitle ?? null) ||
    (body.trim() === '' ? null : body) !== (cook.body ?? null) ||
    cookedOn !== cook.cooked_on ||
    visibility !== cook.visibility ||
    (loadedSources &&
      (sources.map((s) => s.id).join() !== initialSources.map((s) => s.id).join() ||
        JSON.stringify(usesInput(uses)) !== JSON.stringify(usesInput(initialUses))));
  useUnsavedEdits(dirty);
  const tryClose = () => {
    if (busy) {
      // 還在處理照片：停下來；已經送出儲存就不能停
      if (submitted.current) return;
      saveAbort.current?.abort();
      setBusy(false);
    }
    if (dirty) setLeave(true);
    else onClose();
  };
  useEffect(() => () => saveAbort.current?.abort(), []);
  // 儲存開始時，已經打開的可見範圍面板收起來
  useEffect(() => {
    if (busy) setSheet(false);
  }, [busy]);

  const save = async () => {
    const abort = new AbortController();
    saveAbort.current = abort;
    submitted.current = false;
    setBusy(true);
    try {
      const nextBody = body.trim() === '' ? null : body;
      // 照片有動、或換了比例才送完整清單（比例不符的換成輸出好的新照片）；沒動就不帶，資料庫不碰照片
      const photoList =
        photosChanged || photosEdited || ratioChanged
          ? await collectPhotos(
              photos.items.map((p) => p.id),
              ratio,
              {
                pool,
                waitProcessed: photos.waitProcessed,
                waitUploaded: photos.waitUploaded,
                retryUploads: photos.retry,
                job: (item, spec) => ({ sourceId: item.id, spec, source: () => photos.getSource(photos.items.find((p) => p.id === item.id) as PhotoItem) }),
              },
              abort.signal,
            )
          : undefined;
      if (abort.signal.aborted) return;
      submitted.current = true;
      // 代表照換了（含重新裁切、調色）：先拿掉公開頁的舊預覽圖，拿不掉就不儲存，免得拿掉的照片還掛在預覽上
      if (photoList && photoList[0]?.id !== initialPhotoIds.current[0]) await clearSharePreview(cook.id);
      await updateCook(
        cook.id,
        cook.updated_at,
        { title: title.trim(), subtitle: subtitle.trim() === '' ? null : subtitle, body: nextBody, cooked_on: cookedOn, visibility, ...(ratioChanged ? { photo_ratio: ratio } : {}) },
        [...sources.map((s) => ({ kind: 'ancestor' as const, ancestor_id: s.id })), ...usesInput(uses)],
        photoList,
      );
      // 只記改了哪一類，不記內容
      if (title.trim() !== cook.title) track('cook.edited', { field: 'title' });
      if (nextBody !== (cook.body ?? null)) track('cook.edited', { field: 'body' });
      if (cookedOn !== cook.cooked_on) track('cook.edited', { field: 'date' });
      if (sources.map((s) => s.id).join() !== initialSources.map((s) => s.id).join()) track('cook.edited', { field: 'links' });
      if (photosChanged || photosEdited || ratioChanged) track('cook.edited', { field: 'photos' });
      onSaved();
    } catch (e) {
      if (isAbort(e)) return;
      if (e instanceof PhotosNotReady) toast(t('cook.edit.photosNotReady'));
      else if (e instanceof CookError && (e.code === 'photo_file_missing' || e.code === 'photo_edits_pending')) {
        // 做好的輸出作廢，再按一次會重新輸出、重傳
        pool.invalidate();
        toast(t('cook.edit.photosNotReady'));
      } else if (e instanceof CookError && e.code === 'cook_conflict') toast(t('cook.edit.conflict'));
      else if (e instanceof CookError && e.code === 'source_invalid') toast(sourceInvalidMessage(e));
      else if (e instanceof CookError && e.code === 'text_too_long') {
        toast(t('record.write.tooLong', { field: t(e.detail.field === 'body' ? 'record.write.field.body' : e.detail.field === 'subtitle' ? 'record.write.field.subtitle' : 'record.write.field.title'), over: e.detail.over ?? 0 }));
      } else toast(t('cook.edit.failed'));
      if (saveAbort.current === abort) setBusy(false);
    }
  };

  return (
    <section>
      <TopBar
        className=""
        pinned
        title={t('cook.edit.title')}
        onBack={tryClose}
        right={
          // 和編輯照片的「完成」同一種文字按鈕
          <button
            type="button"
            data-press="fill"
            className="relative flex min-h-11 shrink-0 items-center justify-center border-0 bg-transparent px-1 text-body font-bold text-brand-text disabled:opacity-50"
            aria-label={busy ? t('cook.edit.saving') : undefined}
            disabled={busy || title.trim() === '' || !loadedSources || !photosLoaded || photoCount < 1}
            onClick={() => void save()}
          >
            {/* 儲存中：字留著佔位，寬度不變，標題不會跳動 */}
            <span className={busy ? 'invisible' : ''}>{t('cook.edit.save')}</span>
            {busy && <Spinner className="absolute size-5 border-2 border-brand-text/35! border-t-brand-text!" />}
          </button>
        }
        below={progress.show ? <PublishProgress progress={progress.progress} fraction={progress.fraction} /> : undefined}
      />
      {isPublic && visibility === 'friends' && <p className="m-0 mb-2 text-center text-small text-ink-muted">{t('publicShare.editNotice')}</p>}
      <div className="mb-4" inert={busy}>
        {photoRows.isError ? (
          <p role="alert" className="m-0 py-6 text-center text-caption text-error">{t('cook.edit.photosLoadFailed')}</p>
        ) : !photosLoaded ? (
          <p className="m-0 py-6 text-center text-caption text-ink-muted">{t('cook.edit.photosLoading')}</p>
        ) : (
          <>
            <PhotoEditor
              items={photos.items}
              statusOf={photos.statusOf}
              onAdd={addPhotos}
              onRemove={(id) => {
                photos.remove(id);
                toast(t('record.photos.removed'), { action: { label: t('record.photos.undo'), onClick: photos.undo } });
              }}
              onMove={photos.move}
              onRetry={photos.retry}
              ratio={ratio}
              onRatio={setRatio}
              onEdits={photos.applyEdits}
              openLarge={photos.openLarge}
              locked={busy}
            />
            {photoCount === 0 && <p role="alert" className="m-0 mt-1 text-small text-error">{t('cook.edit.photosMin')}</p>}
          </>
        )}
      </div>
      <div className="flex flex-col gap-4" inert={busy}>
        {/* 和發紀錄 5b 一樣的合併區塊：菜名（打字時有建議）與副標題 */}
        <TitleBlock title={title} onTitle={setTitle} subtitle={subtitle} onSubtitle={setSubtitle} />
        <div className="flex flex-col gap-1">
          <label htmlFor="cook-edit-body" className="text-caption text-ink-muted">{t('record.write.body')}</label>
          <MultilineInput cardRadius id="cook-edit-body" value={body} onChange={setBody} maxLength={bodyMax} placeholder={t('record.write.bodyPlaceholder')} />
        </div>
        <label className="flex flex-col gap-1 text-caption text-ink-muted">
          {t('cook.edit.date')}
          <input type="date" max={todayLocal()} className={`${FIELD} h-12 w-full min-w-0 max-w-full appearance-none`} value={cookedOn} onChange={(e) => e.target.value && e.target.value <= todayLocal() && setCookedOn(e.target.value)} />
        </label>
        <SourcesBlock sources={sources} onChange={setSources} />
        <UsesBlock uses={uses} onChange={setUses} selfId={cook.id} cookedOn={cookedOn} />
        <ListGroup>
          <ListRow chevron
            label={t('record.write.visibility')}
            icon={visibility === 'friends' ? 'people' : 'lock'}
            value={t(`record.write.visibility.${visibility}`)}
            onClick={() => setSheet(true)}
          />
        </ListGroup>
      </div>
      {leave && (
        <ConfirmDialog
          title={t('cook.edit.leaveTitle')}
          body={t('cook.edit.leaveWarn')}
          cancelLabel={t('cook.edit.leaveStay')}
          confirmLabel={t('cook.edit.leaveConfirm')}
          onConfirm={() => onClose()}
          onClose={() => setLeave(false)}
        />
      )}
      {sheet && <VisibilitySheet value={visibility} onPick={setVisibility} onClose={() => setSheet(false)} />}
    </section>
  );
}
