import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { newId } from '@zhusha/core';
import { useLocation, useNavigate, useParams } from 'react-router';
import {
  CookError,
  getCook,
  getCookPhotos,
  getCookSources,
  getCookUses,
  listMyDishes,
  publishCook,
  saveCook,
  type Visibility,
} from '../../data/cooks.ts';
import { useMySettings } from '../../data/hooks.ts';
import { track } from '../../data/track.ts';
import type { Ancestor } from '../../data/links.ts';
import { t } from '../../i18n/index.ts';
import { fromCookUse, todayLocal, usesInput, type UsedItem } from '../uses/model.ts';
import { sourceInvalidMessage } from '../uses/errors.ts';
import { Celebrate } from './Celebrate.tsx';
import { EmptyPick } from './EmptyPick.tsx';
import { bodyLengthClass, canPublish, findDishGroup, MAX_PHOTOS, resolveVersion, type VersionPick } from './model.ts';
import { PhotoStage } from './PhotoStage.tsx';
import { openPhotoPicker, takePickedFiles } from './pickPhotos.ts';
import { usePhotos } from './usePhotos.ts';
import { VersionSheet } from './VersionSheet.tsx';
import { VisibilitySheet } from './VisibilitySheet.tsx';
import { WriteStage, type SaveStatus } from './WriteStage.tsx';
import { useToast } from '../shell/Toast.tsx';

const SAVE_DELAY_MS = 900;

export interface StartFrom {
  title: string;
  ancestor: Ancestor | null;
  wishId?: string;
}

// 發一筆紀錄：5a 整理照片 → 5b 寫內容。草稿每次有改動就存到雲端（save_cook），
// 照片檔先傳到 Storage，傳完的才寫進草稿；沒傳完的暫存在手機（04 ADR-06）。
export function RecordPage() {
  const { id: cookId = '' } = useParams();
  const navigate = useNavigate();
  // 「又做了一次」帶進來的菜名與版本：這次接在那個版本後面
  const locationState = (useLocation().state as { versionId?: string; title?: string; from?: StartFrom } | null) ?? null;
  const again = locationState;
  // 從想做或分享進來帶的菜名、來源與想做的 ID（發佈時把那筆想做標成做出來了）
  const fromRef = useRef(locationState?.from ?? null);
  const againRef = useRef(again?.versionId && again.title !== undefined ? { versionId: again.versionId, title: again.title } : null);
  const toast = useToast();
  const queryClient = useQueryClient();
  const settings = useMySettings();
  const dishesQuery = useQuery({ queryKey: ['my-dishes'], queryFn: listMyDishes });
  const dishes = useMemo(() => dishesQuery.data ?? [], [dishesQuery.data]);
  const dishesReady = dishesQuery.isSuccess || dishesQuery.isError;

  const [stage, setStage] = useState<'photos' | 'write'>('photos');
  const [ready, setReady] = useState(false);
  const [checked, setChecked] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [title, setTitle] = useState('');
  const [subtitle, setSubtitle] = useState('');
  const [body, setBody] = useState('');
  const [visibility, setVisibility] = useState<Visibility | null>(null);
  const [sources, setSources] = useState<Ancestor[]>([]);
  const [uses, setUses] = useState<UsedItem[]>([]);
  const [cookedOn, setCookedOn] = useState(() => todayLocal());
  const [pick, setPick] = useState<VersionPick>({ kind: 'auto' });
  const [sheet, setSheet] = useState<'version' | 'visibility' | null>(null);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('idle');
  const [publishing, setPublishing] = useState(false);
  const [celebrating, setCelebrating] = useState(false);

  const photos = usePhotos(cookId, (kind) =>
    toast(kind === 'overflow' ? t('record.photos.overflow', { max: MAX_PHOTOS }) : t('record.photos.processFailed')),
  );

  const updatedAt = useRef<string | null>(null);
  const loadedVersionId = useRef<string | null>(null);
  const newVersionId = useRef(newId());
  const started = useRef(false);
  // 產品事件用：這筆從哪裡開始的、是不是從草稿接回來的、有沒有連著想做
  const entryRef = useRef<'plus' | 'wish' | 'dish_page' | 'share_in'>(
    fromRef.current?.wishId ? 'wish' : fromRef.current ? 'share_in' : againRef.current ? 'dish_page' : 'plus',
  );
  const resumedRef = useRef(false);
  const wishLinked = useRef(Boolean(fromRef.current?.wishId));

  // ── 開始：剛選好的照片，或讀回草稿 ──
  useEffect(() => {
    if (started.current || !cookId) return;
    started.current = true;
    const picked = takePickedFiles();
    if (picked.length > 0) {
      photos.add(picked);
      track('cook.start', { entry: entryRef.current });
      if (againRef.current) {
        setTitle(againRef.current.title);
        setPick({ kind: 'existing', id: againRef.current.versionId });
      }
      if (fromRef.current) {
        if (fromRef.current.title) setTitle(fromRef.current.title);
        if (fromRef.current.ancestor) setSources([fromRef.current.ancestor]);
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
          const pending = await photos.load([]);
          void pending;
          return;
        }
        if (cook.status !== 'draft') {
          void navigate('/', { replace: true });
          return;
        }
        const [rows, srcs, usedRows] = await Promise.all([getCookPhotos(cookId), getCookSources(cookId), getCookUses(cookId)]);
        await photos.load(rows);
        resumedRef.current = true;
        if (cook.wish_id) wishLinked.current = true;
        setTitle(cook.title);
        setSubtitle(cook.subtitle ?? '');
        setBody(cook.body ?? '');
        setVisibility(cook.visibility as Visibility);
        setSources(srcs.flatMap((s) => (s.ancestors ? [s.ancestors] : [])));
        setUses(usedRows.filter((u) => u.direction === 'uses').map(fromCookUse));
        setCookedOn(cook.cooked_on);
        updatedAt.current = cook.updated_at;
        loadedVersionId.current = cook.version_id;
        if (cook.version_id) newVersionId.current = cook.version_id;
        setStage(rows.length > 0 && cook.title ? 'write' : 'photos');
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

  // 讀回來的草稿如果接在已經有紀錄的版本，記成使用者選的
  useEffect(() => {
    const id = loadedVersionId.current;
    if (!id || !dishesReady) return;
    if (dishes.some((d) => d.versions.some((v) => v.version_id === id))) setPick({ kind: 'existing', id });
    loadedVersionId.current = null;
  }, [dishes, dishesReady]);

  // ── 接在哪個版本 ──
  // 菜名沒改的話，以帶進來的版本所在的那道菜為準（版本的菜名不一定等於整道菜最近一筆的菜名）
  const againGroup =
    againRef.current && title === againRef.current.title
      ? (dishes.find((d) => d.versions.some((v) => v.version_id === againRef.current?.versionId)) ?? null)
      : null;
  const group = againGroup ?? findDishGroup(dishes, title);
  const groupIds = group?.versions.map((v) => v.version_id) ?? [];
  const effectivePick: VersionPick =
    (pick.kind === 'existing' && groupIds.includes(pick.id)) || (pick.kind === 'branch' && groupIds.includes(pick.from))
      ? pick
      : { kind: 'auto' };
  const version = dishesReady ? resolveVersion(effectivePick, dishes, title, newVersionId.current) : null;
  const versionName = !group
    ? null
    : effectivePick.kind === 'branch'
      ? effectivePick.label
      : (group.versions.find((v) => v.version_id === version?.id)?.name ?? group.versions[0]?.name ?? null);

  // ── 草稿自動存 ──
  const readyPhotos = photos.items.filter((p) => photos.statusOf(p) === 'ready');
  const effectiveVisibility: Visibility = visibility ?? (settings.data?.default_visibility as Visibility | undefined) ?? 'friends';
  const payload = {
    fields: { title, subtitle, body, ...(visibility ? { visibility } : {}) },
    version,
    photos: readyPhotos.map((p) => ({ id: p.id, width: p.width, height: p.height, caption: p.caption ?? null, taken_at: p.takenAt ?? null })),
    sources: [...sources.map((s) => ({ kind: 'ancestor' as const, ancestor_id: s.id })), ...usesInput(uses)],
  };
  const signature = JSON.stringify(payload);
  const latest = useRef({ payload, signature });
  latest.current = { payload, signature };
  const savedSignature = useRef<string | null>(null);
  const created = useRef(false);
  const wishPending = useRef<string | null>(fromRef.current?.wishId ?? null);
  const closed = useRef(false);
  const chain = useRef<Promise<boolean>>(Promise.resolve(true));
  const timer = useRef<number | undefined>(undefined);

  const hasContent = payload.photos.length > 0 || title.trim() !== '' || subtitle.trim() !== '' || body.trim() !== '' || sources.length > 0 || uses.length > 0;

  const runSave = useCallback(async (): Promise<boolean> => {
    const { payload: p, signature: sig } = latest.current;
    if (closed.current || !p.version || sig === savedSignature.current) return true;
    setSaveStatus('saving');
    const attempt = () =>
      saveCook({ id: cookId, expectedUpdatedAt: updatedAt.current, fields: wishPending.current ? { ...p.fields, wish_id: wishPending.current } : p.fields, version: p.version, photos: p.photos, sources: p.sources });
    try {
      let cook;
      try {
        cook = await attempt();
      } catch (e) {
        if (!(e instanceof CookError && e.code === 'cook_conflict')) throw e;
        // 別的地方也改了這份草稿：以這裡為準，拿最新的時間再存一次
        updatedAt.current = (await getCook(cookId))?.updated_at ?? null;
        cook = await attempt();
      }
      updatedAt.current = cook.updated_at;
      if (!created.current) track('cook.draft_saved');
      created.current = true;
      // 想做的 ID 只在第一次存進雲端時送；之後草稿自己記著
      wishPending.current = null;
      savedSignature.current = sig;
      setSaveStatus('saved');
      // 「＋」面板與「我的菜」的草稿列要看到最新的菜名
      void queryClient.invalidateQueries({ queryKey: ['drafts'] });
      return true;
    } catch (e) {
      if (e instanceof CookError && e.code === 'wish_not_found' && wishPending.current) {
        // 那筆想做已經不在了：不記它，照常存草稿
        wishPending.current = null;
        return runSave();
      }
      if (e instanceof CookError && e.code === 'photo_file_missing') {
        // 檔案還沒傳完就被列進去了：等下次變動再存
        setSaveStatus('saving');
        return false;
      }
      setSaveStatus('failed');
      return false;
    }
  }, [cookId, queryClient]);

  const saveNow = useCallback(() => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
    chain.current = chain.current.then(runSave);
    return chain.current;
  }, [runSave]);

  useEffect(() => {
    if (!ready || !dishesReady || closed.current) return;
    if (signature === savedSignature.current || (!created.current && !hasContent)) return;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void saveNow(), SAVE_DELAY_MS);
  }, [signature, ready, dishesReady, hasContent, saveNow]);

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
  const allUploaded = photos.items.every((p) => photos.statusOf(p) === 'ready');
  const publishable = canPublish({ title, photoCount: photos.items.length, allUploaded });

  const publish = async () => {
    setPublishing(true);
    try {
      const saved = await saveNow();
      if (!saved || !updatedAt.current) {
        toast(t('record.write.saveFailed'));
        return;
      }
      await publishCook(cookId, { expectedUpdatedAt: updatedAt.current });
      closed.current = true;
      track('cook.publish', {
        entry: entryRef.current,
        photoCount: Math.min(photos.items.length, 10),
        hasBody: body.trim() !== '',
        bodyLength: bodyLengthClass(body),
        sourceContinue: false,
        sourceAdopt: false,
        sourceAncestor: sources.length > 0,
        visibility: effectiveVisibility,
        distanceSet: false,
        newVersion: Boolean(version && 'new' in version && version.new),
      });
      if (effectivePick.kind === 'branch') track('version.branched');
      if (resumedRef.current) track('cook.draft_published');
      if (wishLinked.current) track('wish.cooked');
      void queryClient.invalidateQueries({ queryKey: ['my-dishes'] });
      void queryClient.invalidateQueries({ queryKey: ['published-cooks'] });
      void queryClient.invalidateQueries({ queryKey: ['drafts'] });
      void queryClient.invalidateQueries({ queryKey: ['wishes'] });
      setCelebrating(true);
    } catch (e) {
      if (e instanceof CookError && e.code === 'text_too_long') {
        toast(t('record.write.tooLong', { field: t(e.detail.field === 'body' ? 'record.write.field.body' : e.detail.field === 'subtitle' ? 'record.write.field.subtitle' : 'record.write.field.title'), over: e.detail.over ?? 0 }));
      } else if (e instanceof CookError && e.code === 'cook_incomplete') {
        toast(t('record.write.needTitle'));
      } else if (e instanceof CookError && e.code === 'photo_file_missing') {
        toast(t('record.photos.waiting'));
      } else if (e instanceof CookError && e.code === 'cook_conflict') {
        toast(t('record.write.conflict'));
      } else if (e instanceof CookError && e.code === 'source_invalid') {
        toast(sourceInvalidMessage(e));
      } else {
        toast(t('record.write.publishFailed'));
      }
    } finally {
      setPublishing(false);
    }
  };

  const removePhoto = (id: string) => {
    photos.remove(id);
    toast(t('record.photos.removed'), { action: { label: t('record.photos.undo'), onClick: photos.undo } });
  };

  if (loadFailed) return <p role="alert" className="m-0 pt-24 text-center text-caption text-error">{t('record.loadFailed')}</p>;
  if (celebrating) return <Celebrate onDone={() => void navigate('/', { replace: true })} />;
  if (!checked) return null;
  if (!ready) {
    // 草稿不存在、也沒有照片可以接：當成還沒選照片
    return <EmptyPick onBack={() => void navigate('/', { replace: true })} onPick={() => openPhotoPicker((f) => photos.add(f))} />;
  }
  if (photos.items.length === 0) {
    return <EmptyPick onBack={() => void navigate(-1)} onPick={() => openPhotoPicker((f) => photos.add(f))} />;
  }

  return (
    <>
      {stage === 'photos' ? (
        <PhotoStage
          items={photos.items}
          statusOf={photos.statusOf}
          onAdd={photos.add}
          onRemove={removePhoto}
          onMove={photos.move}
          onRetry={photos.retry}
          onBack={() => void navigate(-1)}
          onNext={() => setStage('write')}
        />
      ) : (
        <WriteStage
          photos={photos.items}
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
          cookId={cookId}
          cookedOn={cookedOn}
          visibility={effectiveVisibility}
          onVisibility={() => setSheet('visibility')}
          versionGroup={group}
          versionName={versionName}
          onVersion={() => setSheet('version')}
          saveStatus={saveStatus}
          canPublish={publishable}
          waitingUpload={!allUploaded}
          publishing={publishing}
          onPublish={() => void publish()}
          onEditPhotos={() => setStage('photos')}
          onBack={() => setStage('photos')}
        />
      )}
      {sheet === 'version' && group && (
        <VersionSheet group={group} value={version?.id ?? null} onPick={setPick} onClose={() => setSheet(null)} />
      )}
      {sheet === 'visibility' && (
        <VisibilitySheet value={effectiveVisibility} onPick={setVisibility} onClose={() => setSheet(null)} />
      )}
    </>
  );
}
