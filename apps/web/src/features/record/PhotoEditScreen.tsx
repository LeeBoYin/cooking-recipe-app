import { useCallback, useEffect, useRef, useState, type CSSProperties, type PointerEvent, type WheelEvent } from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate, useNavigationType } from 'react-router';
import type { PhotoEdit, PhotoRatio } from '../../data/cooks.ts';
import { t } from '../../i18n/index.ts';
import { clampState, frameSize, pan, pinch, zoomAt, type CropState, type Fingers } from '../../photos/cropMath.ts';
import {
  applyToAll,
  draftOf,
  hasStrength,
  lookOf,
  setCrop,
  setLook,
  toEdit,
  undoApplyToAll,
  type Drafts,
  type Look,
} from '../../photos/lookEdits.ts';
import { cropFromState, PHOTO_FILTERS, photoGeometry, sameEdit, stateFromCrop } from '../../photos/photoEdit.ts';
import { ratioFrame } from '../../photos/ratio.ts';
import { useUnsavedEdits } from '../../pwa/unsaved.ts';
import { ConfirmDialog } from '../../ui/ConfirmDialog.tsx';
import { useContainTouchScroll } from '../../ui/useContainTouchScroll.ts';
import { Tabs } from '../../ui/Tabs.tsx';
import { Icon } from '../shell/Icon.tsx';
import { CanvasSlot } from './CanvasSlot.tsx';
import { EditThumbs } from './EditThumbs.tsx';
import { isPhotoEditEntry, PHOTO_EDIT_MARK } from './photoEditNav.ts';
import type { PhotoItem } from './usePhotos.ts';
import { useLookLayers } from './useLookLayers.ts';

// 5e 編輯照片：全螢幕，蓋在整理照片上面（17 畫面 5e、第五節〈編輯照片〉）。
// 底部兩頁「調色」「裁切」共用上面的大圖、下面的縮圖列、取消與完成。
export type EditPage = 'color' | 'crop';
const PAGES: readonly EditPage[] = ['color', 'crop'];

const HOLD_MS = 200; // 手指停在大圖這麼久才算「按住看原圖」
const MOVE_SLOP = 8; // 停留前移動超過這麼多算是滑動換照片
const SWIPE_MIN = 48; // 左右滑超過這麼多才換照片

const UNDO_GUARD_MS = 600; // 「全部套用」剛變成「復原」時先不接受點擊，連點兩下才不會馬上復原

const WANT_LARGE_ZOOM = 1.001; // 開始放大才換最大的那個檔

const actionClass = 'flex min-h-11 items-center gap-1.5 border-0 bg-transparent px-3 text-small text-ink-muted';

export type OpenLarge = (item: PhotoItem) => Promise<{ url: string; release: () => void }>;

type Large = { id: string; url: string; release: () => void; shown: boolean };

export function PhotoEditScreen({
  items,
  startId,
  startPage,
  ratio,
  openLarge,
  onCancel,
  onDone,
}: {
  // 可以編輯的照片（處理好的），順序同整理照片
  items: PhotoItem[];
  startId: string;
  startPage: EditPage;
  ratio: PhotoRatio;
  openLarge: OpenLarge;
  onCancel: () => void;
  // 只傳有改的照片；沒改過的不動
  onDone: (changes: Map<string, PhotoEdit | null>) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  useContainTouchScroll(root);
  const [currentId, setCurrentId] = useState(startId);
  const [page, setPage] = useState<EditPage>(startPage);
  // 每張照片各自記住的調整（濾鏡、強度、裁切的位置）。事件裡一律從 draftsRef 算下一步：
  // 連續的事件在 React 重畫前就到了，不能用 render 時的 state
  const [drafts, setDrafts] = useState<Drafts>(() => Object.fromEntries(items.map((p) => [p.id, draftOf(p.edit)])));
  const draftsRef = useRef(drafts);
  // 剛做完「全部套用」可以復原；做了別的調整就不再提供
  const [undo, setUndo] = useState<Record<string, Look> | null>(null);
  const update = useCallback((fn: (d: Drafts) => Drafts, keepUndo = false) => {
    draftsRef.current = fn(draftsRef.current);
    setDrafts(draftsRef.current);
    if (!keepUndo) setUndo(null);
  }, []);
  const [undoReady, setUndoReady] = useState(false);
  useEffect(() => {
    setUndoReady(false);
    if (!undo) return;
    const timer = window.setTimeout(() => setUndoReady(true), UNDO_GUARD_MS);
    return () => window.clearTimeout(timer);
  }, [undo]);
  // 複製的濾鏡與強度，只留到離開編輯畫面
  const [clip, setClip] = useState<Look | null>(null);
  const [holding, setHolding] = useState(false);
  // 手指正在拖的狀態（照片像素，沒四捨五入）；存起來的位置會取到小數 4 位，連續的小動作不能被它吃掉
  const live = useRef(new Map<string, CropState>());
  const [asking, setAsking] = useState(false);

  const index = Math.max(0, items.findIndex((p) => p.id === currentId));
  const item = items[index] as PhotoItem;
  const changes = () => {
    const out = new Map<string, PhotoEdit | null>();
    for (const p of items) {
      const next = toEdit(draftsRef.current[p.id]);
      if (!sameEdit(next, p.edit)) out.set(p.id, next);
    }
    return out;
  };
  const dirty = changes().size > 0;
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  // 改過還沒按「完成」：點推播換頁前要先問
  useUnsavedEdits(dirty);

  // ── 離開：完成、取消、手機的返回 ──
  const navigate = useNavigate();
  const location = useLocation();
  const navigationType = useNavigationType();
  const locRef = useRef(location);
  locRef.current = location;
  const startPath = useRef(location.pathname);
  const pushed = useRef(false);
  const ownKey = useRef<string | null>(null);
  const onTop = useRef(false); // 我們推的那一筆還在最上面
  const leaving = useRef(false);
  const callbacks = useRef({ onCancel, onDone, changes });
  callbacks.current = { onCancel, onDone, changes };

  const pushEntry = useCallback(() => {
    const loc = locRef.current;
    onTop.current = true;
    ownKey.current = null;
    void navigate(`${loc.pathname}${loc.search}${loc.hash}`, { state: { ...(loc.state as object | null), [PHOTO_EDIT_MARK]: true } });
  }, [navigate]);

  useEffect(() => {
    if (pushed.current) return;
    pushed.current = true;
    pushEntry();
  }, [pushEntry]);

  const finish = useCallback((kind: 'cancel' | 'done') => {
    if (leaving.current) return;
    leaving.current = true;
    // 還在最上面的那一筆退掉；已經被返回退掉的就不用
    if (onTop.current) {
      onTop.current = false;
      void navigate(-1);
    }
    if (kind === 'done') callbacks.current.onDone(callbacks.current.changes());
    else callbacks.current.onCancel();
  }, [navigate]);

  // 取消：有改過才先問
  const requestCancel = useCallback(() => {
    if (leaving.current) return;
    if (dirtyRef.current) setAsking(true);
    else finish('cancel');
  }, [finish]);

  useEffect(() => {
    if (leaving.current) return;
    const marked = isPhotoEditEntry(location.state);
    if (marked) {
      ownKey.current = location.key;
      onTop.current = true;
      return;
    }
    // 我們推的那一筆被退掉了（手機的返回）：等於取消。換到別頁時整個畫面會卸載，不用處理
    if (ownKey.current !== null && location.key !== ownKey.current && location.pathname === startPath.current) {
      ownKey.current = null;
      onTop.current = false;
      // 取代（同一頁又從推播打開，已經問過有沒有改到一半）：直接關；返回：改過先問
      if (dirtyRef.current && navigationType !== 'REPLACE') setAsking(true);
      else finish('cancel');
    }
  }, [location, navigationType, finish]);

  // 返回已經退掉了那一筆：繼續編輯就再推一筆，下次返回才又等於取消
  const keepEditing = () => {
    if (leaving.current) return;
    setAsking(false);
    if (!onTop.current) pushEntry();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !asking) requestCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [asking, requestCancel]);

  // ── 大圖：先用 1080px，開始放大才換成最大的那個檔 ──
  const [large, setLarge] = useState<Large | null>(null);
  const largeRef = useRef<Large | null>(null);
  largeRef.current = large;
  const wanting = useRef<string | null>(null);
  const failed = useRef(new Set<string>());
  const alive = useRef(true);
  const dropLarge = useCallback(() => {
    wanting.current = null;
    largeRef.current?.release();
    largeRef.current = null;
    setLarge(null);
  }, []);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      largeRef.current?.release();
    };
  }, []);
  // 換到別張就放掉：同一時間最多只留一張大圖
  useEffect(() => {
    if ((largeRef.current && largeRef.current.id !== currentId) || (wanting.current && wanting.current !== currentId)) dropLarge();
  }, [currentId, dropLarge]);

  const wantLarge = (p: PhotoItem) => {
    if (largeRef.current?.id === p.id || wanting.current === p.id || failed.current.has(p.id)) return;
    wanting.current = p.id;
    openLarge(p).then(
      (opened) => {
        // 等的時候已經換張、或離開了：放掉
        if (!alive.current || wanting.current !== p.id) {
          opened.release();
          return;
        }
        largeRef.current?.release();
        const next = { id: p.id, ...opened, shown: false };
        largeRef.current = next;
        setLarge(next);
      },
      () => {
        // 載入失敗：維持 1080px，不擋操作
        failed.current.add(p.id);
        if (wanting.current === p.id) wanting.current = null;
      },
    );
  };
  const largeFailed = () => {
    if (!largeRef.current) return;
    failed.current.add(largeRef.current.id);
    dropLarge();
  };

  // ── 裁切 ──
  const box = useRef<HTMLDivElement>(null);
  const [side, setSide] = useState(0); // 大圖的正方形格子邊長
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setSide(Math.floor(Math.min(el.clientWidth, el.clientHeight)));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const geometry = photoGeometry(ratio);
  const { width: pw, height: ph } = item;
  const frame = ratioFrame(ratio);
  const frameW = (side * frame.width) / 100; // 框在畫面上的寬
  const frameH = (side * frame.height) / 100;
  // 事件裡一律用 current()：連續的 pointermove 在 React 重畫前就到了，不能用 render 時的 state
  const current = () => clampState(pw, ph, geometry, live.current.get(item.id) ?? stateFromCrop(pw, ph, ratio, draftsRef.current[item.id]?.crop));
  const state = current();
  const rectW = frameSize(pw, ph, geometry, state.zoom).width;
  const scale = frameW > 0 ? frameW / rectW : 1;

  const set = (next: CropState) => {
    const clamped = clampState(pw, ph, geometry, next);
    live.current.set(item.id, clamped);
    const crop = cropFromState(pw, ph, ratio, clamped);
    const id = item.id;
    update((d) => setCrop(d, id, crop));
    if (clamped.zoom > WANT_LARGE_ZOOM) wantLarge(item);
  };
  const reset = () => {
    const id = item.id;
    live.current.set(id, stateFromCrop(pw, ph, ratio, undefined));
    update((d) => setCrop(d, id, undefined));
  };

  const pointers = useRef(new Map<number, { x: number; y: number }>());
  // 兩指手勢開始時的照片狀態與兩指位置；之後每個事件都從這裡算
  const pinching = useRef<{ start: CropState; from: Fingers } | null>(null);
  // 縮放時以手指中點為不動點：相對框中心的畫面位置
  const anchorOf = (x: number, y: number) => {
    const r = box.current?.getBoundingClientRect();
    return r ? { x: x - (r.left + r.width / 2), y: y - (r.top + r.height / 2) } : { x: 0, y: 0 };
  };
  const fingers = (): Fingers => {
    const [a, b] = [...pointers.current.values()];
    if (!a || !b) return { x: 0, y: 0, distance: 0 };
    return { ...anchorOf((a.x + b.x) / 2, (a.y + b.y) / 2), distance: Math.hypot(a.x - b.x, a.y - b.y) };
  };
  // 放上或放開手指：剛好兩指時（重新）記下起點
  const restartPinch = () => {
    pinching.current = pointers.current.size === 2 ? { start: current(), from: fingers() } : null;
  };
  const onPointerDown = (e: PointerEvent) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    restartPinch();
  };
  const onPointerMove = (e: PointerEvent) => {
    const prev = pointers.current.get(e.pointerId);
    if (!prev || frameW <= 0) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 1) {
      set(pan(pw, ph, geometry, current(), frameW, e.clientX - prev.x, e.clientY - prev.y));
    } else if (pointers.current.size === 2 && pinching.current) {
      const { start, from } = pinching.current;
      set(pinch(pw, ph, geometry, start, frameW, from, fingers()));
    }
  };
  const onPointerUp = (e: PointerEvent) => {
    pointers.current.delete(e.pointerId);
    restartPinch();
  };
  const onWheel = (e: WheelEvent) => {
    if (frameW <= 0) return;
    const a = anchorOf(e.clientX, e.clientY);
    const cur = current();
    set(zoomAt(pw, ph, geometry, cur, frameW, cur.zoom * Math.exp(-e.deltaY / 400), a.x, a.y));
  };

  const go = (delta: number) => {
    const next = items[index + delta];
    if (next) setCurrentId(next.id);
  };
  const edited = drafts[item.id]?.crop !== undefined;

  // ── 調色 ──
  const look = drafts[item.id] ?? draftOf(null);
  const showLarge = large?.id === item.id ? large : null;
  const { layers, tiles, failed: lookFailed } = useLookLayers({
    id: item.id,
    src: item.src,
    largeUrl: showLarge?.url ?? null,
    filter: look.filter,
    width: pw,
    height: ph,
    ratio,
    crop: look.crop,
    wantTiles: page === 'color',
  });
  // 還沒畫好調色時先不放編輯前的（不閃一下）；按住看原圖時一定放
  const lookPending = look.filter !== 'original' && !layers && !lookFailed;

  const chooseFilter = (filter: Look['filter']) => {
    const id = item.id;
    if (draftsRef.current[id]?.filter === filter) return; // 再點一次選中的沒有反應
    update((d) => setLook(d, id, { filter }));
  };
  const setStrength = (strength: number) => {
    const id = item.id;
    update((d) => setLook(d, id, { strength }));
  };
  const copyLook = () => setClip(lookOf(draftsRef.current[item.id] ?? draftOf(null)));
  const pasteLook = () => {
    if (!clip) return;
    const id = item.id;
    update((d) => setLook(d, id, clip));
  };
  const applyAll = () => {
    const source = lookOf(draftsRef.current[item.id] ?? draftOf(null));
    const prev = applyToAll(draftsRef.current, items.map((p) => p.id), source).prev;
    update((d) => applyToAll(d, items.map((p) => p.id), source).next, true);
    setUndo(prev);
  };
  const undoApply = () => {
    if (!undo || !undoReady) return;
    const prev = undo;
    update((d) => undoApplyToAll(d, prev));
  };

  // 滑動換照片、按住看原圖：手指停在大圖 200ms 才切換；停留前移動超過 8px 算滑動
  const gesture = useRef<{ x: number; y: number; id: number; mode: 'pending' | 'hold' | 'swipe'; timer: number } | null>(null);
  const endGesture = useCallback(() => {
    const g = gesture.current;
    if (!g) return;
    window.clearTimeout(g.timer);
    gesture.current = null;
    setHolding(false);
  }, []);
  useEffect(() => endGesture, [endGesture]);
  useEffect(() => {
    if (page !== 'color') endGesture();
  }, [page, endGesture]);
  const colorDown = (e: PointerEvent) => {
    if (gesture.current) {
      endGesture(); // 第二根手指：不算滑動也不算按住
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    const g = {
      x: e.clientX,
      y: e.clientY,
      id: e.pointerId,
      mode: 'pending' as const,
      timer: window.setTimeout(() => {
        const cur = gesture.current;
        if (cur && cur.mode === 'pending') {
          cur.mode = 'hold';
          setHolding(true);
        }
      }, HOLD_MS),
    };
    gesture.current = g;
  };
  const colorMove = (e: PointerEvent) => {
    const g = gesture.current;
    if (!g || g.id !== e.pointerId || g.mode !== 'pending') return;
    if (Math.hypot(e.clientX - g.x, e.clientY - g.y) > MOVE_SLOP) {
      window.clearTimeout(g.timer);
      g.mode = 'swipe';
    }
  };
  const colorUp = (e: PointerEvent) => {
    const g = gesture.current;
    if (!g || g.id !== e.pointerId) return;
    const dx = e.clientX - g.x;
    const dy = e.clientY - g.y;
    const swiped = g.mode === 'swipe' && e.type === 'pointerup' && Math.abs(dx) >= SWIPE_MIN && Math.abs(dx) > Math.abs(dy);
    endGesture();
    if (swiped) go(dx < 0 ? 1 : -1);
  };

  const imgStyle = {
    width: pw,
    height: ph,
    transform: `translate(${-state.cx * scale}px, ${-state.cy * scale}px) scale(${scale})`,
  };

  return createPortal(
    <div
      ref={root}
      role="dialog"
      aria-modal="true"
      aria-label={t('record.photoEdit.title')}
      inert={asking}
      className="fixed inset-0 z-50 flex flex-col bg-bg text-ink"
    >
      <div className="flex items-center justify-between px-4 pt-[max(env(safe-area-inset-top),8px)]">
        <button type="button" data-press="fill" onClick={requestCancel} className="flex min-h-11 items-center gap-1 border-0 bg-transparent p-0 text-body text-ink">
          <Icon name="close" size={22} />
          {t('record.photoEdit.cancel')}
        </button>
        <button type="button" data-press="fill" onClick={() => finish('done')} className="flex min-h-11 items-center gap-1 border-0 bg-transparent p-0 text-body font-bold text-brand-text">
          <Icon name="check" size={22} />
          {t('record.photoEdit.done')}
        </button>
      </div>

      <div ref={box} className="flex min-h-0 flex-1 items-center justify-center">
        <div
          role="img"
          aria-label={page === 'crop' ? t('record.photoEdit.frame') : t('record.photoEdit.colorFrame')}
          onPointerDown={page === 'crop' ? onPointerDown : colorDown}
          onPointerMove={page === 'crop' ? onPointerMove : colorMove}
          onPointerUp={page === 'crop' ? onPointerUp : colorUp}
          onPointerCancel={page === 'crop' ? onPointerUp : colorUp}
          onWheel={page === 'crop' ? onWheel : undefined}
          // 不跳出系統的圖片選單
          onContextMenu={(e) => e.preventDefault()}
          style={{ width: side, height: side }}
          className="relative shrink-0 touch-none select-none overflow-hidden bg-bg [-webkit-touch-callout:none]"
        >
          {side > 0 && (
            <>
              {/* 照片還沒畫好時，框裡先墊 surface */}
              <div aria-hidden="true" style={{ width: frameW, height: frameH }} className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 bg-surface" />
              {/* 照片本身的大小是原圖的尺寸、用縮放放進框裡；換圖檔時版面不變，位置不會跳。
                  有調色又還沒畫好時先不放編輯前的，免得閃一下（按住看原圖時一定放） */}
              <img
                src={item.src || undefined}
                alt=""
                draggable={false}
                style={{ ...imgStyle, visibility: lookPending && !holding ? 'hidden' : 'visible' }}
                className="pointer-events-none absolute left-1/2 top-1/2 max-w-none origin-top-left"
              />
              {showLarge && (
                <img
                  src={showLarge.url}
                  alt=""
                  draggable={false}
                  onLoad={() => setLarge((l) => (l && l.url === showLarge.url ? { ...l, shown: true } : l))}
                  onError={largeFailed}
                  style={{ ...imgStyle, opacity: showLarge.shown ? 1 : 0, visibility: lookPending && !holding ? 'hidden' : 'visible' }}
                  className="pointer-events-none absolute left-1/2 top-1/2 max-w-none origin-top-left"
                />
              )}
              {/* 調色：下面是「自動」，上面是該濾鏡強度 100，用透明度表示強度；按住看原圖時藏起來 */}
              {layers && look.filter !== 'original' && (
                <>
                  <CanvasSlot
                    canvas={layers.auto}
                    style={{ ...imgStyle, visibility: holding ? 'hidden' : 'visible' }}
                    className="pointer-events-none absolute left-1/2 top-1/2 origin-top-left"
                  />
                  {layers.styled && hasStrength(look.filter) && (
                    <CanvasSlot
                      canvas={layers.styled}
                      style={{ ...imgStyle, opacity: look.strength / 100, visibility: holding ? 'hidden' : 'visible' }}
                      className="pointer-events-none absolute left-1/2 top-1/2 origin-top-left"
                    />
                  )}
                </>
              )}
              {/* 固定的裁切框。框外用頁面底色蓋住：調色頁整個蓋掉、只看到成品；裁切頁蓋 70%，超出框的照片淡淡看得到。裁切頁框裡有三等分線 */}
              <div
                aria-hidden="true"
                style={{ width: frameW, height: frameH, boxShadow: `0 0 0 999px ${page === 'crop' ? 'color-mix(in srgb, var(--color-bg) 70%, transparent)' : 'var(--color-bg)'}` }}
                className={`pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 border border-solid ${page === 'crop' ? 'border-ink/40' : 'border-transparent'}`}
              >
                {page === 'crop' && (
                  <>
                    <span className="absolute inset-y-0 left-1/3 w-px bg-white/40" />
                    <span className="absolute inset-y-0 left-2/3 w-px bg-white/40" />
                    <span className="absolute inset-x-0 top-1/3 h-px bg-white/40" />
                    <span className="absolute inset-x-0 top-2/3 h-px bg-white/40" />
                  </>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* 兩頁的控制區疊在同一格：高度一樣，切換時大圖與縮圖列都不動；沒選中的看不到、也不能操作 */}
      <div className="grid grid-cols-1">
        <div inert={page !== 'color'} className={`col-start-1 row-start-1 flex flex-col gap-1 px-4 pt-2 ${page === 'color' ? '' : 'invisible'}`}>
          {/* 拉桿：左弱右強，不顯示數字也不寫「強度」（只給螢幕報讀軟體）。選「原圖」「自動」時不顯示，位置留著 */}
          <div className={`flex min-h-11 items-center ${hasStrength(look.filter) ? '' : 'invisible'}`}>
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={look.strength}
              aria-label={t('record.photoEdit.strength')}
              aria-hidden={!hasStrength(look.filter)}
              tabIndex={hasStrength(look.filter) ? 0 : -1}
              onChange={(e) => setStrength(Number(e.currentTarget.value))}
              className="slider m-0 w-full touch-none"
              style={{ '--p': look.strength } as CSSProperties}
            />
          </div>
          <div role="radiogroup" aria-label={t('record.photoEdit.filters')} className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-1 pt-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {PHOTO_FILTERS.map((f) => {
              const on = look.filter === f;
              return (
                <button
                  key={f}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => chooseFilter(f)}
                  className="flex shrink-0 flex-col items-center gap-1 border-0 bg-transparent p-0 text-ink"
                >
                  <span className={`block size-[52px] overflow-hidden rounded-thumb bg-surface ${on ? 'outline outline-2 outline-ink' : ''}`}>
                    {tiles && <CanvasSlot canvas={tiles.canvases[f]} className="size-full" />}
                  </span>
                  <span className={`text-caption ${on ? 'font-bold' : ''}`}>{t(`record.photoEdit.filter.${f}`)}</span>
                </button>
              );
            })}
          </div>
          {items.length > 1 && (
            <div className="flex items-center justify-center gap-2">
              <button type="button" data-press="fill" onClick={copyLook} className={actionClass}>
                <Icon name="copy" size={16} />
                {t('record.photoEdit.copy')}
              </button>
              <button type="button" data-press="fill" disabled={!clip} onClick={pasteLook} className={`${actionClass} disabled:opacity-40`}>
                <Icon name="paste" size={16} />
                {t('record.photoEdit.paste')}
              </button>
              {/* 套用後原地變成「復原」（只復原這一次），做了別的調整才變回來。兩種文案疊在同一格，寬度不變、旁邊的按鈕不移動 */}
              <button
                type="button"
                data-press="fill"
                aria-disabled={undo !== null && !undoReady}
                onClick={undo ? undoApply : applyAll}
                className="grid min-h-11 items-center border-0 bg-transparent px-3 text-small text-ink-muted"
              >
                <span className={`col-start-1 row-start-1 flex items-center justify-center gap-1.5 ${undo ? 'invisible' : ''}`}>
                  <Icon name="photoCheck" size={16} />
                  {t('record.photoEdit.applyAll')}
                </span>
                <span className={`col-start-1 row-start-1 flex items-center justify-center gap-1.5 font-bold text-brand-text ${undo ? '' : 'invisible'}`}>
                  <Icon name="rotateCcw" size={16} />
                  {t('record.photoEdit.undo')}
                </span>
              </button>
              <span role="status" className="sr-only">
                {undo && t('record.photoEdit.appliedAll')}
              </span>
            </div>
          )}
        </div>

        <div inert={page !== 'crop'} className={`col-start-1 row-start-1 flex flex-col items-center gap-1 px-4 pt-2 ${page === 'crop' ? '' : 'invisible'}`}>
          {/* 這張裁切過才出現；沒出現時位置留著（兩頁一樣高） */}
          <button
            type="button"
            data-press="fill"
            onClick={reset}
            className={`${actionClass} ${edited ? '' : 'invisible'}`}
          >
            <Icon name="rotateCcw" size={16} />
            {t('record.photoEdit.reset')}
          </button>
        </div>
      </div>

      {/* 縮圖列：只有一張時不顯示。和底部的切換列隔開一點，免得按錯 */}
      {items.length > 1 && (
        <div className="pb-2 pt-1">
          <EditThumbs items={items} drafts={drafts} index={index} ratio={ratio} onSelect={(i) => setCurrentId((items[i] as PhotoItem).id)} />
        </div>
      )}

      {/* 底部固定兩頁：和底部分頁列同一套膠囊 */}
      <div className="mx-auto w-60 pb-[max(env(safe-area-inset-bottom),16px)] pt-1">
        <Tabs
          variant="segmented"
          floating
          backToTopOnReselect={false}
          label={t('record.photoEdit.pages')}
          value={page}
          onChange={setPage}
          items={PAGES.map((pg) => ({ id: pg, label: t(`record.photoEdit.page.${pg}`), icon: pg === 'color' ? 'sliders' : 'crop' }))}
        />
      </div>

      {asking && (
        <ConfirmDialog
          title={t('record.photoEdit.discard.title')}
          body={t('record.photoEdit.discard.body')}
          confirmLabel={t('record.photoEdit.discard.confirm')}
          cancelLabel={t('record.photoEdit.discard.stay')}
          onConfirm={() => finish('cancel')}
          onClose={keepEditing}
        />
      )}
    </div>,
    document.body,
  );
}
