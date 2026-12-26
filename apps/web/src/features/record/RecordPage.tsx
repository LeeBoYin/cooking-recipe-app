import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { newId, normalizeTerm } from '@zhusha/core';
import { useLocation, useNavigate, useParams } from 'react-router';
import {
  CookError,
  discardDraft,
  getCook,
  getCookLookInvites,
  getCookPhotos,
  getCookSources,
  getCookUses,
  getLookSuggestions,
  listMyDishes,
  publishCook,
  saveCook,
  type MyDish,
  type PhotoRatio,
  type Visibility,
} from '../../data/cooks.ts';
import { currentUserId } from '../../data/account.ts';
import { listFriends } from '../../data/friends.ts';
import { useMySettings, useTextLimit } from '../../data/hooks.ts';
import { FRIENDS_KEY, friendsQueryOptions } from '../friends/queries.ts';
import { refreshFeedAfterOwnPost } from '../feed/useFeed.ts';
import { removeUnusedPhotoFiles } from '../../data/photos.ts';
import { cookMyWishQueryOptions } from '../../data/cookQueries.ts';
import { dishNameInText } from '../../data/dishes.ts';
import { closeInviteCard, loadInviteCard } from '../../data/invite.ts';
import { track } from '../../data/track.ts';
import type { FriendCook } from '../../data/cooks.ts';
import type { Ancestor } from '../../data/links.ts';
import type { WishWithAncestor } from '../../data/wishes.ts';
import { t } from '../../i18n/index.ts';
import { needsOutput, outputSpecOf } from '../../photos/output.ts';
import { normalizeEdit } from '../../photos/photoEdit.ts';
import { unusedAfterPublish } from '../../photos/publishCleanup.ts';
import { nearestRatio } from '../../photos/ratio.ts';
import { collectPhotos, isAbort, PhotosNotReady } from '../../photos/publishPhotos.ts';
import { useHoldAutoReload, useUnsavedEdits } from '../../pwa/unsaved.ts';
import { useScreenReady } from '../../perf/marks.ts';
import { ConfirmDialog } from '../../ui/ConfirmDialog.tsx';
import { fromCookUse, todayLocal, usesInput, type UsedItem } from '../uses/model.ts';
import { sourceInvalidMessage } from '../uses/errors.ts';
import { Celebrate } from './Celebrate.tsx';
import { Moment } from './Moment.tsx';
import type { CookMoment } from './moment.ts';
import { draftStale, overLimit, sameDraft, sameIds, type DraftPayload, type DraftStale, type ServerDraft } from './draftSync.ts';
import { StaleDraftDialog } from './StaleDraftDialog.tsx';
import { EmptyPick } from './EmptyPick.tsx';
import { lookSummary } from './look.ts';
import { LookInviteSheet } from './LookInviteSheet.tsx';
import { bodyLengthClass, canPublish, defaultCookedOn, discardNeedsConfirm, dishOfVersion, effectivePick, exitDelta, leaveFirstStep, MAX_PHOTOS, openingStep, pickDish, recordOrder, recordStepPath, recordWritePath, resolveDishLink, resolveVersion, stepDepth, withRecordOrder, withSheetPick, autoWishId, wishPickEffect, type DishLink, type VersionPick, type VersionSheetPick } from './model.ts';
import { MyDishSheet } from './MyDishSheet.tsx';
import { useDebounced } from './TitleBlock.tsx';
import { PhotoStage } from './PhotoStage.tsx';
import { openPhotoPicker, takePickedFiles } from './pickPhotos.ts';
import { usePhotos, type PhotoItem } from './usePhotos.ts';
import { PublishProgress, useOutputPool, usePublishProgress } from './publishUi.tsx';
import { VersionSheet } from './VersionSheet.tsx';
import { VisibilitySheet } from './VisibilitySheet.tsx';
import { WriteStage, type SaveStatus } from './WriteStage.tsx';
import { useToast } from '../shell/Toast.tsx';

const SAVE_DELAY_MS = 900;

export interface StartFrom {
  title: string;
  ancestor: Ancestor | null;
  wishId?: string;
  // 接著做：朋友的那一筆紀錄（朋友的紀錄頁的「我做了」、來自朋友紀錄的想做的「我做了」）
  continueCookId?: string;
}

// 發一筆紀錄：選照片與整理 /record/:id（5a-0／5a）、寫內容 /record/:id/write（5b）。
// 寫新紀錄先選照片；打開已經寫了菜名的草稿先看到寫內容，返回的方向跟著反過來（recordOrder）。草稿每次有改動就存到雲端（save_cook），
// 照片檔先傳到 Storage，傳完的才寫進草稿；沒傳完的暫存在手機（04 ADR-06）。
export function RecordPage() {
  const { id: cookId = '', '*': sub } = useParams();
  const navigate = useNavigate();
  const isWrite = sub === 'write';
  const isWriteRef = useRef(isWrite);
  isWriteRef.current = isWrite;
  // 「又做了一次」帶進來的菜名與版本：這次接在那個版本後面
  const locationState = (useLocation().state as { versionId?: string; title?: string; from?: StartFrom } | null) ?? null;
  const again = locationState;
  const order = recordOrder(locationState) ?? 'photos';
  const orderRef = useRef(order);
  orderRef.current = order;
  // 從想做或分享進來帶的菜名、來源與想做的 ID（發佈時把那筆想做標成做出來了）
  const fromRef = useRef(locationState?.from ?? null);
  const againRef = useRef(again?.versionId && again.title !== undefined ? { versionId: again.versionId, title: again.title } : null);
  const toast = useToast();
  const queryClient = useQueryClient();
  const settings = useMySettings();
  const dishesQuery = useQuery({ queryKey: ['my-dishes'], queryFn: listMyDishes });
  const dishes = useMemo(() => dishesQuery.data ?? [], [dishesQuery.data]);
  const dishesReady = dishesQuery.isSuccess || dishesQuery.isError;

  const [ready, setReady] = useState(false);
  const [checked, setChecked] = useState(false);
  // 草稿不是用查詢讀的：讀完就馬上放進畫面，拿那一刻當資料到的時間
  useScreenReady('record', checked, Date.now());
  const [loadFailed, setLoadFailed] = useState(false);
  const [title, setTitle] = useState('');
  const [subtitle, setSubtitle] = useState('');
  const [body, setBody] = useState('');
  const [visibility, setVisibility] = useState<Visibility | null>(null);
  const [sources, setSources] = useState<Ancestor[]>([]);
  const [uses, setUses] = useState<UsedItem[]>([]);
  const [continueId, setContinueId] = useState<string | null>(null);
  // 請朋友來看勾了誰（02 K）
  const [lookInvites, setLookInvites] = useState<string[]>([]);
  // 從哪一則想做來的（草稿的 wish_id）：從想做卡片進來的，或寫的時候按「＋ 從想做挑…」挑的
  const [wishId, setWishId] = useState<string | null>(() => fromRef.current?.wishId ?? null);
  const [cookedOn, setCookedOn] = useState(() => todayLocal());
  const [pick, setPick] = useState<VersionPick>({ kind: 'auto' });
  // 草稿上回答「不是這道菜」的那道菜（我的菜的分組鍵）
  // 讀回來的草稿接在哪個版本已經確定（之前才開始存）
  const [versionSettled, setVersionSettled] = useState(false);
  const [notSameKey, setNotSameKey] = useState<string | null>(null);
  const [sheet, setSheet] = useState<'version' | 'visibility' | 'mine' | 'look' | null>(null);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('idle');
  // 菜名、副標題太長時那一欄先不存（草稿整份一起存，送出去會連其他欄位都被資料庫退回）
  const titleOver = overLimit(title, useTextLimit('title'));
  const subtitleOver = overLimit(subtitle, useTextLimit('subtitle'));
  const tooLongField = titleOver > 0 ? 'title' : subtitleOver > 0 ? 'subtitle' : null;
  // 草稿會自動存，離開時也會；只有沒存成功的、太長沒存的才算還沒儲存
  useUnsavedEdits(saveStatus === 'failed' || tooLongField !== null);
  // 換新版不在寫紀錄時自動重新載入
  useHoldAutoReload();
  const [publishing, setPublishing] = useState(false);
  const [celebrating, setCelebrating] = useState(false);
  const [moment, setMoment] = useState<CookMoment | null>(null);
  // 第一篇朋友看得到的紀錄：慶祝畫面多問一句要不要邀請朋友
  const [askInvite, setAskInvite] = useState(false);
  const left = useRef(false);
  const [leaveAsk, setLeaveAsk] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);
  // 別台裝置發佈、改過或丟掉了這份草稿：之後一律不存、不刪
  const staleRef = useRef<DraftStale | null>(null);
  const [staleAsk, setStaleAsk] = useState<DraftStale | null>(null);

  // 整篇照片共用的比例（null：還沒有照片可以決定）。預設照第一張的方向，之後只有作者能改
  const [ratio, setRatio] = useState<PhotoRatio | null>(null);
  const { pool } = useOutputPool();
  // 發佈中：可以停下來的階段（還在處理照片）用它中止；送出發佈之後就不能停
  const publishAbort = useRef<AbortController | null>(null);
  const submitted = useRef(false);
  // 發佈成功後用不到的照片檔。慶祝的畫面還會用到草稿的照片，等它關掉才刪
  const unusedPhotoIds = useRef<string[]>([]);

  const photos = usePhotos(cookId, (kind) =>
    toast(kind === 'overflow' ? t('record.photos.overflow', { max: MAX_PHOTOS }) : t('record.photos.processFailed')),
    true,
  );

  const updatedAt = useRef<string | null>(null);
  // 剛讀回來的草稿在伺服器上的樣子：什麼都沒改就不重存
  const baseline = useRef<ServerDraft | null>(null);
  // 送出去但沒收到回應的存檔：伺服器上可能就是其中一份
  const unconfirmed = useRef<DraftPayload[]>([]);
  // 發佈送出去了、沒收到回應：伺服器上可能已經是自己發佈的
  const publishUnconfirmed = useRef(false);
  const loadedVersionId = useRef<string | null>(null);
  const newVersionId = useRef(newId());
  const started = useRef(false);
  // 產品事件用：這筆從哪裡開始的、是不是從草稿接回來的、有沒有連著想做
  const entryRef = useRef<'plus' | 'wish' | 'friend_cook' | 'dish_page' | 'share_in'>(
    fromRef.current?.wishId ? 'wish' : fromRef.current?.continueCookId ? 'friend_cook' : fromRef.current ? 'share_in' : againRef.current ? 'dish_page' : 'plus',
  );
  const resumedRef = useRef(false);
  // 這次才開的新草稿（選了照片進來，或網址的草稿還不存在）；之前就存在的草稿不是
  const isNewDraft = useRef(false);
  // 雲端草稿現在記著的邀請清單：有改才送給 save_cook
  const serverLook = useRef<string[]>([]);
  // 雲端草稿現在記著的 wish_id：和 wishId 不同才送給 save_cook（草稿長期記著的想做就算被刪了也不會擋存檔）
  const serverWish = useRef<string | null>(null);
  // 雲端草稿現在記著的 not_same_dish_key：和 notSameKey 不同才送（沒回答過就一直不送，舊版資料庫也能存）
  const serverNotSame = useRef<string | null>(null);
  const loadedTitle = useRef('');
  // 做的日期預設只在草稿剛建立、照片加好時算一次；使用者自己改過、或是讀回來的草稿都不再覆蓋
  const dateSettled = useRef(false);

  // ── 開始：剛選好的照片，或讀回草稿 ──
  useEffect(() => {
    if (started.current || !cookId) return;
    started.current = true;
    const picked = takePickedFiles();
    if (picked.length > 0) {
      isNewDraft.current = true;
      photos.add(picked);
      track('cook.start', { entry: entryRef.current });
      if (againRef.current) {
        setTitle(againRef.current.title);
        setPick({ kind: 'existing', id: againRef.current.versionId, atTitle: normalizeTerm(againRef.current.title) });
      }
      if (fromRef.current) {
        if (fromRef.current.title) setTitle(fromRef.current.title);
        if (fromRef.current.ancestor) setSources([fromRef.current.ancestor]);
        if (fromRef.current.continueCookId) setContinueId(fromRef.current.continueCookId);
      }
      setReady(true);
      setChecked(true);
      return;
    }
    void (async () => {
      try {
        const cook = await getCook(cookId);
        if (!cook) {
          // 草稿還沒存過、也沒有照片：回到選照片
          isNewDraft.current = true;
          await photos.load([]);
          setChecked(true);
          return;
        }
        if (cook.status !== 'draft') {
          photos.forget();
          void navigate('/', { replace: true });
          return;
        }
        const [rows, srcs, usedRows, invited] = await Promise.all([getCookPhotos(cookId), getCookSources(cookId), getCookUses(cookId), getCookLookInvites(cookId)]);
        await photos.load(rows);
        setRatio((cook.photo_ratio as PhotoRatio | null) ?? null);
        resumedRef.current = true;
        baseline.current = { cook, photos: rows, sources: srcs, lookInvites: invited };
        serverLook.current = invited;
        setLookInvites(invited);
        serverWish.current = cook.wish_id;
        serverNotSame.current = cook.not_same_dish_key;
        loadedTitle.current = cook.title;
        setNotSameKey(cook.not_same_dish_key);
        dateSettled.current = true;
        setWishId(cook.wish_id);
        setTitle(cook.title);
        setSubtitle(cook.subtitle ?? '');
        setBody(cook.body ?? '');
        setVisibility(cook.visibility as Visibility);
        setSources(srcs.flatMap((s) => (s.ancestors ? [s.ancestors] : [])));
        setUses(usedRows.filter((u) => u.direction === 'uses').map(fromCookUse));
        setContinueId(srcs.find((s) => s.kind === 'continue')?.source_cook_id ?? null);
        setCookedOn(cook.cooked_on);
        updatedAt.current = cook.updated_at;
        loadedVersionId.current = cook.version_id;
        // 先換好網址再畫，才不會閃一下整理照片。讀到一半就離開的不能換，會換掉別的頁
        const opening = openingStep({ state: locationState, isWrite: isWriteRef.current, hasPhotos: rows.length > 0, title: cook.title });
        if (opening && alive.current) {
          void navigate(opening === 'write' ? recordWritePath(cookId) : recordStepPath(cookId), { replace: true, state: withRecordOrder(locationState, opening) });
        }
        setReady(true);
        setChecked(true);
      } catch {
        setLoadFailed(true);
      }
    })();
    // 只在進來時跑一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cookId]);

  // 離開時還沒發佈、也有內容：記一次放棄（只記停在哪一步）
  const stage: 'photos' | 'write' = isWrite && ready && photos.items.length > 0 ? 'write' : 'photos';
  const stageRef = useRef(stage);
  stageRef.current = stage;
  useEffect(
    () => () => {
      if (!closed.current && (created.current || latest.current.payload.photos.length > 0)) track('cook.abandon', { step: stageRef.current });
    },
    [],
  );

  // 沒有草稿、也沒有暫存的照片：回到 5a-0
  useEffect(() => {
    if (!ready && started.current && photos.items.length > 0) setReady(true);
  }, [ready, photos.items.length]);

  // 寫內容的網址但沒有照片可寫（草稿不存在、或照片都不在了）：換成選照片，下面沒有墊頁
  useEffect(() => {
    if (!isWrite || !checked || photos.items.length > 0) return;
    const timer = setTimeout(() => void navigate(recordStepPath(cookId), { replace: true, state: withRecordOrder(null, 'photos') }), 0);
    return () => clearTimeout(timer);
  }, [isWrite, checked, photos.items.length, cookId, navigate]);

  // 比例預設照第一張照片的方向（草稿讀回來還沒有比例的也照第一張）；之後排序、增減照片都不自動改
  const firstPhoto = photos.items[0];
  useEffect(() => {
    if (ratio !== null || !ready || !firstPhoto?.processed) return;
    setRatio(nearestRatio(firstPhoto.width / firstPhoto.height));
  }, [ratio, ready, firstPhoto]);

  // 做的日期預設：照片裡最早的拍攝日期（晚於今天的不算），都沒有就是今天。照片都處理完時算一次
  useEffect(() => {
    if (dateSettled.current || !ready) return;
    if (photos.items.length === 0 || !photos.items.every((p) => p.processed)) return;
    dateSettled.current = true;
    setCookedOn(defaultCookedOn(photos.items.map((p) => p.takenAt)));
  }, [ready, photos.items]);

  // 讀回來的草稿的版本：從草稿的 version_id 找回是哪道菜（不從菜名重算）。
  // 版本還沒有任何紀錄（草稿自己的新版本）就繼續用它，不另外生一個；找不到那道菜時重新判斷。等這一步做完才開始存，避免先存成別的版本
  useEffect(() => {
    if (!ready || !dishesReady || versionSettled) return;
    const id = loadedVersionId.current;
    if (id) {
      if (dishOfVersion(dishes, id)) setPick({ kind: 'existing', id, atTitle: normalizeTerm(loadedTitle.current) });
      else newVersionId.current = id;
    }
    loadedVersionId.current = null;
    setVersionSettled(true);
  }, [dishes, dishesReady, ready, versionSettled]);

  // ── 是不是以前做過的那道菜（02 A）──
  // 菜名裡的字典菜名由資料庫找（dish_name_in_text），很接近的比對才用得到
  const debouncedTitle = useDebounced(title.trim(), 250);
  const dictQuery = useQuery({
    queryKey: ['dish-in-text', debouncedTitle],
    queryFn: () => dishNameInText(debouncedTitle),
    enabled: dishes.length > 0 && debouncedTitle !== '',
    staleTime: 5 * 60 * 1000,
    placeholderData: keepPreviousData,
  });
  const prevLink = useRef<DishLink | null>(null);
  const link: DishLink = dishesReady
    ? resolveDishLink({ dishes, title, dictName: dictQuery.data ?? null, pick, notSameKey, prev: prevLink.current })
    : { kind: 'new' };
  if (dishesReady) prevLink.current = link;
  const effPick = effectivePick(link, pick);
  const version = dishesReady && versionSettled ? resolveVersion(link, pick, newVersionId.current) : null;
  // 卡片上菜名後面的版本名稱（版本的名字，原本那個版本沒有名字就不寫）：那道菜有兩個以上的版本、或這次另開一個版本時才顯示
  const versionName =
    link.kind !== 'joined'
      ? null
      : effPick.kind === 'branch'
        ? effPick.label
        : link.dish.versions.length > 1
          ? (link.dish.versions.find((v) => v.version_id === version?.id)?.label ?? null)
          : null;
  const pickDishNow = (dish: MyDish) => {
    setTitle(dish.last_title);
    setPick(pickDish(dish, dish.last_title));
    setNotSameKey(null);
  };
  const confirmDish = (dish: MyDish) => setPick(pickDish(dish, title, true));
  const rejectDish = (dish: MyDish) => {
    setNotSameKey(dish.group_key);
    setPick({ kind: 'auto' });
  };
  const pickFromSheet = (p: VersionSheetPick) => setPick(withSheetPick(p, title, link.kind === 'joined' && link.how === 'confirmed'));

  // ── 請朋友來看：只在好友看得到時（02 K）──
  const lookOn = (visibility ?? settings.data?.default_visibility ?? 'friends') === 'friends';
  const friendsQuery = useQuery({ ...friendsQueryOptions, enabled: lookOn });
  // 推薦是資料庫依雲端上的草稿算的：打開面板先把沒存的存好，存完才查；每次打開都重查（lookRound）
  const [lookRound, setLookRound] = useState(0);
  const [lookSaved, setLookSaved] = useState(false);
  const suggestQuery = useQuery({
    queryKey: ['look-suggestions', cookId, wishId, lookRound],
    queryFn: () => getLookSuggestions(cookId, wishId),
    enabled: lookOn && sheet === 'look' && lookSaved,
    gcTime: 0,
    retry: false,
  });

  // ── 草稿自動存 ──
  const readyPhotos = photos.items.filter((p) => photos.statusOf(p) === 'ready');
  const effectiveVisibility: Visibility = visibility ?? (settings.data?.default_visibility as Visibility | undefined) ?? 'friends';
  const payload: DraftPayload = {
    // 沒帶的欄位資料庫不動，留著上次存好的
    fields: { ...(titleOver > 0 ? {} : { title }), ...(subtitleOver > 0 ? {} : { subtitle }), body, cooked_on: cookedOn, ...(visibility ? { visibility } : {}), ...(ratio ? { photo_ratio: ratio } : {}) },
    wishId,
    notSameKey,
    version,
    photos: readyPhotos.map((p) => ({ id: p.id, width: p.width, height: p.height, caption: p.caption ?? null, taken_at: p.takenAt ?? null, edit: normalizeEdit(p.edit) })),
    sources: [
      ...sources.map((s) => ({ kind: 'ancestor' as const, ancestor_id: s.id })),
      ...usesInput(uses),
      ...(continueId ? [{ kind: 'continue' as const, source_cook_id: continueId }] : []),
    ],
    lookInvites: effectiveVisibility === 'private' ? [] : lookInvites,
  };
  const signature = JSON.stringify(payload);
  const latest = useRef({ payload, signature });
  latest.current = { payload, signature };
  const savedSignature = useRef<string | null>(null);
  const created = useRef(false);
  const closed = useRef(false);
  const chain = useRef<Promise<boolean>>(Promise.resolve(true));
  // 正在查「朋友那筆有沒有從它收進來的想做」；存檔與發佈會等它，才不會剛挑完就發佈而漏掉
  const wishLookup = useRef<Promise<void>>(Promise.resolve());
  // 挑朋友的紀錄時自動帶入的那則想做：朋友拿掉時跟著拿掉；自己挑的不會
  const autoWish = useRef<string | null>(null);
  const timer = useRef<number | undefined>(undefined);

  const hasContent = payload.photos.length > 0 || title.trim() !== '' || subtitle.trim() !== '' || body.trim() !== '' || sources.length > 0 || uses.length > 0 || continueId !== null;

  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  // 別台裝置動過這份草稿了：停止自動存，跳出說明；已經離開畫面時（背景存檔才發現）改用提示
  const markStale = useCallback((kind: DraftStale) => {
    staleRef.current = kind;
    if (kind !== 'changed') closed.current = true;
    window.clearTimeout(timer.current);
    timer.current = undefined;
    setSaveStatus('failed');
    setLeaveAsk(false);
    setSheet(null);
    setStaleAsk(kind);
    if (!alive.current) toast(t(`record.stale.${kind}.title`));
  }, [toast]);

  // 丟棄、發佈、離開前先和伺服器比一次。true 是可以繼續；讀不到（沒網路）也讓它繼續，資料庫還會再擋一次
  const checkServer = useCallback(async (): Promise<boolean> => {
    if (staleRef.current) {
      setStaleAsk(staleRef.current);
      return false;
    }
    try {
      const cook = await getCook(cookId);
      const stale = draftStale(cook, updatedAt.current);
      if (!stale) return true;
      // updated_at 不同，但內容是自己送出去、沒收到回應的那一份：接著用
      if (stale === 'changed' && cook && unconfirmed.current.length > 0) {
        const [photoRows, srcs, invited] = await Promise.all([getCookPhotos(cookId), getCookSources(cookId), getCookLookInvites(cookId)]);
        if (unconfirmed.current.some((p) => sameDraft({ cook, photos: photoRows, sources: srcs, lookInvites: invited }, p))) {
          updatedAt.current = cook.updated_at;
          serverLook.current = invited;
          unconfirmed.current = [];
          return true;
        }
      }
      markStale(stale);
      return false;
    } catch {
      return true;
    }
  }, [cookId, markStale]);

  const runSave = useCallback(async (): Promise<boolean> => {
    const { payload: p, signature: sig } = latest.current;
    if (staleRef.current) return false;
    if (closed.current || !p.version || sig === savedSignature.current) return true;
    if (baseline.current && sameDraft(baseline.current, p)) {
      savedSignature.current = sig;
      setSaveStatus('saved');
      return true;
    }
    setSaveStatus('saving');
    const attempt = () =>
      saveCook({ id: cookId, expectedUpdatedAt: updatedAt.current, fields: { ...p.fields, ...(p.wishId !== serverWish.current ? { wish_id: p.wishId } : {}), ...(p.notSameKey !== serverNotSame.current ? { not_same_dish_key: p.notSameKey } : {}) }, version: p.version, photos: p.photos, sources: p.sources, lookInvites: sameIds(p.lookInvites, serverLook.current) ? undefined : p.lookInvites });
    try {
      let cook;
      try {
        cook = await attempt();
      } catch (e) {
        if (!(e instanceof CookError && e.code === 'cook_conflict')) throw e;
        // 不蓋掉別台的改動；只有自己上次送到、沒收到回應的那一份可以接著存
        if (!(await checkServer())) return false;
        cook = await attempt();
      }
      updatedAt.current = cook.updated_at;
      baseline.current = null;
      unconfirmed.current = [];
      void photos.settle(p.photos.map((x) => x.id));
      if (!created.current) track('cook.draft_saved');
      created.current = true;
      serverWish.current = p.wishId;
      serverNotSame.current = p.notSameKey;
      serverLook.current = p.lookInvites;
      savedSignature.current = sig;
      setSaveStatus('saved');
      // 「＋」面板與「我的菜」的草稿列要看到最新的菜名
      void queryClient.invalidateQueries({ queryKey: ['drafts'] });
      return true;
    } catch (e) {
      if (e instanceof CookError && e.code === 'cook_not_draft') {
        markStale('published');
        return false;
      }
      if (e instanceof CookError && e.code === 'cook_not_found' && updatedAt.current !== null) {
        markStale('gone');
        return false;
      }
      if (e instanceof CookError && e.code === 'unknown') unconfirmed.current.push(p);
      if (e instanceof CookError && e.code === 'wish_not_found' && p.wishId !== serverWish.current) {
        // 那筆想做已經不在了：不記它，照常存草稿
        const next = { ...p, wishId: null };
        latest.current = { payload: next, signature: JSON.stringify(next) };
        setWishId(null);
        toast(t('record.wish.gone'));
        return runSave();
      }
      if (e instanceof CookError && e.code === 'invalid_argument' && e.detail.field === 'look_invites') {
        // 勾過的人有的已經不是好友了：拿掉再存。不提示是誰（02 K：都不告訴請的人）
        try {
          const friends = await queryClient.fetchQuery({ queryKey: FRIENDS_KEY, queryFn: listFriends, staleTime: 0 });
          const ids = new Set(friends.map((f) => f.friendId));
          const kept = p.lookInvites.filter((id) => ids.has(id));
          if (kept.length !== p.lookInvites.length) {
            const next = { ...p, lookInvites: kept };
            latest.current = { payload: next, signature: JSON.stringify(next) };
            setLookInvites(kept);
            return runSave();
          }
        } catch {
          // 讀不到好友清單：當成這次沒存成功
        }
      }
      if (e instanceof CookError && e.code === 'source_invalid' && p.sources.some((s) => s.kind === 'continue')) {
        // 朋友的那一筆現在看不到了：拿掉接著做，變動後會自動再存
        setContinueId(null);
        toast(t('record.continue.gone'));
        setSaveStatus('saving');
        return false;
      }
      if (e instanceof CookError && e.code === 'photo_file_missing') {
        // 檔案還沒傳完就被列進去了：等下次變動再存
        setSaveStatus('saving');
        return false;
      }
      setSaveStatus('failed');
      return false;
    }
  }, [cookId, queryClient, photos.settle, checkServer, markStale]);

  const saveNow = useCallback(() => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
    chain.current = chain.current.then(() => wishLookup.current).then(runSave);
    return chain.current;
  }, [runSave]);

  const openLook = () => {
    setLookSaved(false);
    setLookRound((n) => n + 1);
    setSheet('look');
    void saveNow().finally(() => setLookSaved(true));
  };

  useEffect(() => {
    // 發佈中不自動存：等照片傳完時內容會變（草稿的照片清單只列傳好的），自動存會和發佈同時打到伺服器
    // 而互相衝突（cook_conflict）。發佈失敗後 publishing 變回 false，這裡再跑一次接著存
    if (!ready || !dishesReady || closed.current || publishing) return;
    if (signature === savedSignature.current || (!created.current && !hasContent)) return;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void saveNow(), SAVE_DELAY_MS);
  }, [signature, ready, dishesReady, hasContent, saveNow, publishing]);

  // 離開畫面或切到別的 App 時，沒存的馬上存
  useEffect(() => {
    const flush = () => { if (timer.current !== undefined) void saveNow(); };
    const onHide = () => { if (document.visibilityState === 'hidden') flush(); };
    document.addEventListener('visibilitychange', onHide);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      flush();
    };
  }, [saveNow]);

  // ── 發佈 ──
  // 照片還在處理、沒傳完也能按：按了會等它們好（比例要等第一張處理好才知道）
  const publishable = canPublish({ title, photoCount: photos.items.length }) && ratio !== null;

  // 進寫內容就在背景把比例不符的照片輸出、傳好：發佈時多半不用等（02 A〈發佈的等待〉）
  useEffect(() => {
    if (stage !== 'write' || !ratio) return;
    pool.want(
      photos.items.flatMap((p) => {
        const spec = outputSpecOf(ratio, p.edit);
        return p.processed && needsOutput(p, spec) ? [{ sourceId: p.id, spec, source: () => photos.getSource(p) }] : [];
      }),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, ratio, photos.items, pool]);
  const progress = usePublishProgress(publishing, photos.items, ratio, pool);

  // 太長的那一欄沒有存進草稿：發佈或離開前先說明並留在畫面上，不然會用舊的內容發佈、或打的字不見
  const stopTooLong = () => {
    if (!tooLongField) return false;
    toast(t('record.write.tooLong', { field: t(`record.write.field.${tooLongField}`), over: titleOver || subtitleOver }));
    return true;
  };

  const publish = async () => {
    if (stopTooLong()) return;
    const abort = new AbortController();
    publishAbort.current = abort;
    submitted.current = false;
    setPublishing(true);
    setSheet(null);
    try {
      const saved = await saveNow();
      if (abort.signal.aborted) return;
      if (staleRef.current) {
        setStaleAsk(staleRef.current);
        return;
      }
      if (!saved || !updatedAt.current) {
        toast(t('record.write.saveFailed'));
        return;
      }
      // 比例不符的照片換成輸出好的（背景多半已經做好了）、沒傳完的等它傳完；草稿的原圖在發佈成功前都不動
      const list = await collectPhotos(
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
      );
      if (abort.signal.aborted) return;
      // 等照片的這段時間若有存檔還在跑，等它結束、再存一次最新的，updatedAt 才是最新的
      const savedAgain = await saveNow();
      if (abort.signal.aborted) return;
      if (staleRef.current) {
        setStaleAsk(staleRef.current);
        return;
      }
      if (!savedAgain || !updatedAt.current) {
        toast(t('record.write.saveFailed'));
        return;
      }
      // 沒東西要存時 saveNow 不會碰伺服器，而發佈已經發佈的紀錄會回成功。
      // 上一次發佈沒收到回應的不比：可能就是自己發佈的，直接重送（publish_cook 可以重送）
      if (!publishUnconfirmed.current && !(await checkServer())) return;
      if (abort.signal.aborted) return;
      submitted.current = true;
      const published = await publishCook(cookId, { expectedUpdatedAt: updatedAt.current, photos: list });
      closed.current = true;
      unusedPhotoIds.current = unusedAfterPublish(photos.items.map((p) => p.id), pool.finishedIds(), list);
      photos.forget();
      track('cook.publish', {
        entry: entryRef.current,
        photoCount: Math.min(photos.items.length, 10),
        hasBody: body.trim() !== '',
        bodyLength: bodyLengthClass(body),
        sourceContinue: continueId !== null,
        sourceAdopt: false,
        sourceAncestor: sources.length > 0,
        visibility: effectiveVisibility,
        distanceSet: false,
        newVersion: Boolean(version && 'new' in version && version.new),
        moment: published.moment?.kind ?? 'none',
        lookInvites: effectiveVisibility === 'friends' ? lookInvites.length : 0,
      });
      if (effPick.kind === 'branch') track('version.branched');
      if (resumedRef.current) track('cook.draft_published');
      if (latest.current.payload.wishId) track('wish.cooked');
      void queryClient.invalidateQueries({ queryKey: ['my-dishes'] });
      refreshFeedAfterOwnPost(queryClient);
      void queryClient.invalidateQueries({ queryKey: ['drafts'] });
      void queryClient.invalidateQueries({ queryKey: ['wishes'] });
      setMoment(published.moment ?? null);
      setCelebrating(true);
      if (effectiveVisibility === 'friends') void askToInvite();
    } catch (e) {
      publishUnconfirmed.current = e instanceof CookError && e.code === 'unknown';
      if (isAbort(e)) {
        // 按「‹」停下來了：草稿照樣留著
      } else if (e instanceof PhotosNotReady) {
        toast(t('record.photos.notReady'));
      } else if (e instanceof CookError && e.code === 'text_too_long') {
        toast(t('record.write.tooLong', { field: t(e.detail.field === 'body' ? 'record.write.field.body' : e.detail.field === 'subtitle' ? 'record.write.field.subtitle' : 'record.write.field.title'), over: e.detail.over ?? 0 }));
      } else if (e instanceof CookError && e.code === 'cook_incomplete') {
        toast(t('record.write.needTitle'));
      } else if (e instanceof CookError && (e.code === 'photo_file_missing' || e.code === 'photo_edits_pending')) {
        // 檔案被孤兒照片檔掃描清掉了、或照片沒換成輸出好的：做好的輸出作廢，再按一次會重新輸出、重傳
        pool.invalidate();
        toast(t('record.photos.notReady'));
      } else if (e instanceof CookError && e.code === 'cook_conflict') {
        if (await checkServer()) toast(t('record.write.publishFailed'));
      } else if (e instanceof CookError && e.code === 'cook_not_found') {
        markStale('gone');
      } else if (e instanceof CookError && e.code === 'source_invalid') {
        toast(sourceInvalidMessage(e));
      } else {
        toast(t('record.write.publishFailed'));
      }
    } finally {
      if (publishAbort.current === abort) publishAbort.current = null;
      setPublishing(false);
    }
  };

  // 是不是第一次、還有沒有名額，由邀請朋友卡片的規則決定（02 G）：在這裡問過就算出現過一次，動態不再放那張卡片。
  // 慶祝結束了才回來的，留給動態的卡片
  const askToInvite = async () => {
    try {
      const card = await loadInviteCard();
      if (card.started) track('invite_card.shown', { first: card.started === 'first' });
      if (card.started !== 'first' || left.current) return;
      setAskInvite(true);
      await closeInviteCard();
    } catch {
      // 讀不到就照一般的慶祝
    }
  };

  // 寫內容點了哪張照片：回整理照片時大圖就停在那張
  const [focusPhotoId, setFocusPhotoId] = useState<string | null>(null);
  // 寫內容的「‹」：還在處理照片時停下來；已經送出發佈就不能停。先看到寫內容的草稿存好就離開，其他退回整理照片
  const backFromWrite = () => {
    if (publishing) {
      if (submitted.current) return;
      publishAbort.current?.abort();
    }
    if (order === 'photos') void navigate(-1);
    else if (!busy) void saveAndLeave();
  };
  useEffect(() => () => publishAbort.current?.abort(), []);
  useEffect(() => {
    if (!celebrating) return;
    return () => {
      const ids = unusedPhotoIds.current;
      // 沒刪成功（斷線、App 被關掉）就算了，每週的孤兒照片檔掃描會清
      void currentUserId().then((userId) => removeUnusedPhotoFiles(userId, ids)).catch(() => undefined);
    };
  }, [celebrating]);

  // ── 參考了、用了、做的日期 ──
  // 挑想做：設定 wish_id，同時把那則想做的網址與朋友的紀錄帶進來（已經有的不重複）；菜名空著就帶入想做的菜名
  const pickWish = (wish: WishWithAncestor) => {
    const effect = wishPickEffect(wish, { title, sources, continueId });
    autoWish.current = null;
    setWishId(wish.id);
    if (effect.title !== null) setTitle(effect.title);
    if (effect.ancestor) setSources([...sources, effect.ancestor]);
    if (effect.continueId) setContinueId(effect.continueId);
  };
  const removeWish = () => {
    autoWish.current = null;
    setWishId(null);
  };
  // 挑朋友的紀錄：從那一筆收進來的想做一起帶進來，發佈後才會標成做過了
  const pickContinue = (cook: FriendCook) => {
    setContinueId(cook.id);
    if (wishId !== null) return;
    wishLookup.current = queryClient
      .fetchQuery({ ...cookMyWishQueryOptions(cook.id), staleTime: 0 })
      .then((myWish) => {
        const { payload: p } = latest.current;
        const found = autoWishId(cook.id, myWish, { wishId: p.wishId, continueId: p.sources.find((s) => s.kind === 'continue')?.source_cook_id ?? null });
        if (!found) return;
        // 等著的存檔馬上就要用，不等下一次畫面更新
        const next = { ...p, wishId: found };
        latest.current = { payload: next, signature: JSON.stringify(next) };
        autoWish.current = found;
        setWishId(found);
      })
      .catch(() => undefined); // 查不到就不帶，不擋寫紀錄；還可以自己從想做挑
  };
  const removeContinue = () => {
    setContinueId(null);
    if (autoWish.current !== null) removeWish();
  };
  // 改日期：使用者自己改的，之後不再被照片的拍攝日期覆蓋；比新日期晚做的「用了」一起拿掉
  const changeCookedOn = (ymd: string) => {
    dateSettled.current = true;
    setCookedOn(ymd);
    const kept = uses.filter((u) => u.deleted || !u.cookedOn || u.cookedOn <= ymd);
    if (kept.length !== uses.length) {
      setUses(kept);
      toast(t('record.uses.droppedLate'));
    }
  };

  const removePhoto = (id: string) => {
    photos.remove(id);
    toast(t('record.photos.removed'), { action: { label: t('record.photos.undo'), onClick: photos.undo } });
  };

  // ── 離開（17 第五節〈發紀錄的兩步〉）──
  const historyIdx = () => (window.history.state as { idx?: number } | null)?.idx ?? 0;
  // 離開兩步，回到進來之前的那一頁。存檔或刪除要等，等完才看現在在哪一頁
  const exit = () => {
    const delta = exitDelta(historyIdx(), stepDepth(orderRef.current, isWriteRef.current ? 'write' : 'photos'));
    void (delta === null ? navigate('/', { replace: true }) : navigate(delta));
  };
  const anyContent = hasContent || photos.items.length > 0;
  const savedToast = () => toast(t('record.draft.saved'));

  // 伺服器上有沒有這份草稿（存成功過，或送出去了沒收到回應）
  const onServer = () => updatedAt.current !== null || unconfirmed.current.length > 0;

  const discardOnServer = async () => {
    try {
      await discardDraft(cookId, updatedAt.current);
    } catch (e) {
      if (e instanceof CookError && e.code === 'cook_not_found') return; // 別台已經丟掉了
      if (!(e instanceof CookError && e.code === 'cook_conflict' && (await checkServer()))) throw e;
      await discardDraft(cookId, updatedAt.current);
    }
  };

  // 沒存的草稿整筆刪掉（草稿本來就是真的刪除），再離開。回傳 true：別台動過了，刪除的確認框要收起來
  const discardAndLeave = async (): Promise<boolean> => {
    setLeaving(true);
    window.clearTimeout(timer.current);
    timer.current = undefined;
    try {
      await chain.current;
      if (staleRef.current) {
        setStaleAsk(staleRef.current);
        setLeaving(false);
        return true;
      }
      closed.current = true;
      if (onServer()) await discardOnServer();
      photos.forget();
      track('cook.abandon', { step: 'photos' });
      void queryClient.invalidateQueries({ queryKey: ['drafts'] });
      exit();
    } catch (e) {
      closed.current = staleRef.current === 'published' || staleRef.current === 'gone';
      setLeaving(false);
      if (e instanceof CookError && e.code === 'cook_not_draft') markStale('published');
      else if (!staleRef.current) toast(t('record.leave.discardFailed'));
    }
    return staleRef.current !== null;
  };

  // 存好再離開：還沒存完的先存。還在傳的照片繼續在背景傳，下次打開草稿時掛上去
  const saveAndLeave = async () => {
    setSavingDraft(true);
    try {
      const saved = await saveNow();
      if (!saved) {
        if (staleRef.current) setStaleAsk(staleRef.current);
        else toast(t('record.write.saveFailed'));
        return;
      }
      if (stopTooLong()) {
        setLeaveAsk(false);
        return;
      }
      if (!(await checkServer())) return;
      setLeaveAsk(false);
      exit();
      savedToast();
    } finally {
      setSavingDraft(false);
    }
  };

  // 已經存好的草稿直接離開：走之前把沒存的存掉、和伺服器比一次
  const checkingLeave = useRef(false);
  const leaveSaved = async () => {
    if (checkingLeave.current) return;
    checkingLeave.current = true;
    try {
      await saveNow();
      if (staleRef.current === null && stopTooLong()) return;
      if (!(await checkServer())) return;
      exit();
      savedToast();
    } finally {
      checkingLeave.current = false;
    }
  };

  // 選照片與整理照片的「‹」：從寫內容點進來的退回寫內容（照片刪光了沒有內容頁可回，直接離開）
  const backFromFirst = () => {
    if (order === 'write' && photos.items.length > 0) {
      void navigate(-1);
      return;
    }
    const action = leaveFirstStep({ isNewDraft: isNewDraft.current, hasContent: anyContent });
    if (action === 'ask') setLeaveAsk(true);
    else if (action === 'leave_saved') void leaveSaved();
    else if (onServer()) void discardAndLeave();
    else {
      photos.forget();
      exit();
    }
  };

  const busy = leaving || savingDraft;
  // 第一步的「選項」：存草稿並離開（有照片才有）、放棄這篇
  const firstStepMenu = {
    canSaveDraft: photos.items.length > 0,
    needConfirm: discardNeedsConfirm({ isNewDraft: isNewDraft.current, hasPhotos: photos.items.length > 0 }),
    busy,
    onSaveDraft: () => void saveAndLeave(),
    onDiscard: () => discardAndLeave(),
  };
  const leaveDialog = leaveAsk && (
    <ConfirmDialog
      title={t('record.leave.title')}
      primary={{ label: t('record.leave.save'), onClick: () => void saveAndLeave() }}
      confirmLabel={t('record.leave.discard')}
      cancelLabel={t('record.leave.keep')}
      busy={busy}
      onConfirm={() => void discardAndLeave()}
      onClose={() => setLeaveAsk(false)}
    />
  );

  // 別台裝置動過了：安全離開（不刪、不覆蓋），或重新載入看新的內容
  const leaveStale = () => {
    if (staleRef.current !== 'changed') photos.forget();
    closed.current = true;
    for (const key of [['drafts'], ['cook', cookId], ['cook-photos', cookId], ['my-dishes'], ['published-cooks']]) {
      void queryClient.invalidateQueries({ queryKey: key });
    }
    exit();
  };
  const staleDialog = staleAsk && (
    <StaleDraftDialog kind={staleAsk} onLeave={leaveStale} onClose={() => setStaleAsk(null)} />
  );

  if (loadFailed) return <p role="alert" className="m-0 pt-24 text-center text-caption text-error">{t('record.loadFailed')}</p>;
  if (celebrating) {
    const leave = (to: string) => {
      left.current = true;
      if (askInvite) track('invite_card.closed', { action: to === '/' ? 'dismiss' : 'invite' });
      void navigate(to, { replace: true });
    };
    const done = () => leave('/');
    const onInvite = askInvite ? () => leave('/add-friend') : undefined;
    return moment ? (
      <Moment moment={moment} cookedOn={cookedOn} photo={photos.items[0]?.src ?? ''} onDone={done} onInvite={onInvite} />
    ) : (
      <Celebrate onDone={done} onInvite={onInvite} />
    );
  }
  if (!checked) return null;
  if (!ready) {
    // 草稿不存在、也沒有照片可以接：當成還沒選照片
    return <>
      <EmptyPick menu={firstStepMenu} onBack={backFromFirst} onPick={() => openPhotoPicker((f) => photos.add(f))} />
      {leaveDialog}
      {staleDialog}
    </>;
  }
  if (photos.items.length === 0) {
    return <>
      <EmptyPick menu={firstStepMenu} onBack={backFromFirst} onPick={() => openPhotoPicker((f) => photos.add(f))} />
      {leaveDialog}
      {staleDialog}
    </>;
  }

  return (
    <>
      {stage === 'photos' ? (
        <PhotoStage
          startId={focusPhotoId}
          items={photos.items}
          statusOf={photos.statusOf}
          onAdd={photos.add}
          onRemove={removePhoto}
          onMove={photos.move}
          onRetry={photos.retry}
          ratio={ratio}
          onRatio={setRatio}
          onEdits={photos.applyEdits}
          openLarge={photos.openLarge}
          menu={firstStepMenu}
          onBack={backFromFirst}
          nextLabel={t(order === 'write' ? 'record.photos.done' : 'record.photos.next')}
          onNext={() => {
            setFocusPhotoId(null);
            // 寫內容已經墊在下面：退回去，不再疊一頁
            if (order === 'write') void navigate(-1);
            else void navigate(recordWritePath(cookId), { state: withRecordOrder(null, 'photos') });
          }}
        />
      ) : (
        <WriteStage
          photos={photos.items}
          ratio={ratio}
          statusOf={photos.statusOf}
          title={title}
          onTitle={setTitle}
          subtitle={subtitle}
          onSubtitle={setSubtitle}
          body={body}
          onBody={setBody}
          sources={sources}
          onSources={setSources}
          uses={uses}
          onUses={setUses}
          wishId={wishId}
          onPickWish={pickWish}
          onWishRemove={removeWish}
          continueCookId={continueId}
          onPickContinue={pickContinue}
          onContinueRemove={removeContinue}
          cookId={cookId}
          cookedOn={cookedOn}
          onCookedOn={changeCookedOn}
          visibility={effectiveVisibility}
          onVisibility={() => setSheet('visibility')}
          lookValue={effectiveVisibility === 'friends' ? lookSummary(friendsQuery.data, lookInvites) : null}
          onLook={openLook}
          myDishes={dishes}
          dishLink={link}
          versionName={versionName}
          onVersion={() => setSheet('version')}
          onDishYes={confirmDish}
          onDishNo={rejectDish}
          onPickDish={pickDishNow}
          onChooseMine={() => setSheet('mine')}
          // 有一欄太長沒存進去時不能寫「已存好」；原因寫在欄位下方
          saveStatus={tooLongField ? 'failed' : saveStatus}
          canSaveDraft={anyContent}
          savingDraft={savingDraft}
          onSaveDraft={() => void saveAndLeave()}
          onDelete={() => discardAndLeave()}
          busy={busy}
          canPublish={publishable}
          publishing={publishing}
          progress={progress.show ? <PublishProgress progress={progress.progress} fraction={progress.fraction} /> : null}
          onPublish={() => void publish()}
          onEditPhotos={(id) => {
            setFocusPhotoId(id ?? null);
            if (order === 'write') void navigate(recordStepPath(cookId), { state: withRecordOrder(null, 'write') });
            else void navigate(-1);
          }}
          onBack={backFromWrite}
        />
      )}
      {leaveDialog}
      {staleDialog}
      {sheet === 'version' && link.kind === 'joined' && (
        <VersionSheet
          group={link.dish}
          value={version?.id ?? null}
          onPick={pickFromSheet}
          onNotThis={link.how === 'confirmed' ? () => rejectDish(link.dish) : undefined}
          onClose={() => setSheet(null)}
        />
      )}
      {sheet === 'mine' && <MyDishSheet dishes={dishes} onPick={pickDishNow} onClose={() => setSheet(null)} />}
      {sheet === 'visibility' && (
        <VisibilitySheet
          value={effectiveVisibility}
          onPick={(v) => {
            setVisibility(v);
            // 只有自己看：已經勾的清掉
            if (v === 'private') setLookInvites([]);
          }}
          onClose={() => setSheet(null)}
        />
      )}
      {sheet === 'look' && (
        <LookInviteSheet
          // 推薦還在算的時候先顯示載入中，免得名單打開後又跳動；算不出來（網路等）就照好友清單的順序
          friends={suggestQuery.isPending ? undefined : friendsQuery.data}
          failed={friendsQuery.isError}
          suggestions={suggestQuery.data ?? []}
          selected={lookInvites}
          onChange={setLookInvites}
          onClose={() => setSheet(null)}
        />
      )}
    </>
  );
}
