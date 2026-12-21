import { useCallback, useEffect, useRef, useState, type PointerEvent, type WheelEvent } from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate, useNavigationType } from 'react-router';
import type { PhotoEdit, PhotoRatio } from '../../data/cooks.ts';
import { t } from '../../i18n/index.ts';
import { clampState, frameSize, pan, zoomAt, type CropState } from '../../photos/cropMath.ts';
import {
  cropFromState,
  DEFAULT_STRENGTH,
  normalizeEdit,
  photoGeometry,
  sameEdit,
  stateFromCrop,
} from '../../photos/photoEdit.ts';
import { ratioFrame } from '../../photos/ratio.ts';
import { useUnsavedEdits } from '../../pwa/unsaved.ts';
import { ConfirmDialog } from '../../ui/ConfirmDialog.tsx';
import { IconButton } from '../../ui/IconButton.tsx';
import { PhotoDots } from '../../ui/PhotoDots.tsx';
import { useContainTouchScroll } from '../../ui/useContainTouchScroll.ts';
import { Icon } from '../shell/Icon.tsx';
import { isPhotoEditEntry, PHOTO_EDIT_MARK } from './photoEditNav.ts';
import type { PhotoItem } from './usePhotos.ts';

// 5e 編輯照片：全螢幕，蓋在整理照片上面（17 畫面 5e、第五節〈編輯照片〉）。
// 這一段只有「裁切」一頁，底部的頁籤先不放；之後加「調色」時，在 PAGES 加一頁、顯示頁籤，大圖與圓點、箭頭、取消與完成都不用動。
type EditPage = 'crop';
const PAGES: readonly EditPage[] = ['crop'];

const WANT_LARGE_ZOOM = 1.001; // 開始放大才換最大的那個檔

export type OpenLarge = (item: PhotoItem) => Promise<{ url: string; release: () => void }>;

type Large = { id: string; url: string; release: () => void; shown: boolean };

// 改裁切的位置之後的 edit：濾鏡與強度照舊（還沒有調色，沿用原本存的），什麼都沒改就是空的
const withCrop = (prev: PhotoEdit | null, crop: NonNullable<PhotoEdit['crop']> | undefined): PhotoEdit | null =>
  normalizeEdit({ schemaVersion: 1, filter: prev?.filter ?? 'original', strength: prev?.strength ?? DEFAULT_STRENGTH, crop });

export function PhotoEditScreen({
  items,
  startId,
  ratio,
  openLarge,
  onCancel,
  onDone,
}: {
  // 可以編輯的照片（處理好的），順序同整理照片
  items: PhotoItem[];
  startId: string;
  ratio: PhotoRatio;
  openLarge: OpenLarge;
  onCancel: () => void;
  // 只傳有改的照片；沒改過的不動
  onDone: (changes: Map<string, PhotoEdit | null>) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  useContainTouchScroll(root);
  const [currentId, setCurrentId] = useState(startId);
  const [page] = useState<EditPage>(PAGES[0] as EditPage);
  // 每張照片各自記住的調整
  const [edits, setEdits] = useState<Record<string, PhotoEdit | null>>(() =>
    Object.fromEntries(items.map((p) => [p.id, normalizeEdit(p.edit)])),
  );
  // 手指正在拖的狀態（照片像素，沒四捨五入）；存起來的位置會取到小數 4 位，連續的小動作不能被它吃掉
  const live = useRef(new Map<string, CropState>());
  const [asking, setAsking] = useState(false);

  const index = Math.max(0, items.findIndex((p) => p.id === currentId));
  const item = items[index] as PhotoItem;
  const changes = () => {
    const out = new Map<string, PhotoEdit | null>();
    for (const p of items) {
      const next = edits[p.id] ?? null;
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
  const current = () => clampState(pw, ph, geometry, live.current.get(item.id) ?? stateFromCrop(pw, ph, ratio, edits[item.id]?.crop));
  const state = current();
  const rectW = frameSize(pw, ph, geometry, state.zoom).width;
  const scale = frameW > 0 ? frameW / rectW : 1;

  const set = (next: CropState) => {
    const clamped = clampState(pw, ph, geometry, next);
    live.current.set(item.id, clamped);
    const crop = cropFromState(pw, ph, ratio, clamped);
    setEdits((prev) => ({ ...prev, [item.id]: withCrop(prev[item.id] ?? null, crop) }));
    if (clamped.zoom > WANT_LARGE_ZOOM) wantLarge(item);
  };
  const reset = () => {
    live.current.set(item.id, stateFromCrop(pw, ph, ratio, undefined));
    setEdits((prev) => ({ ...prev, [item.id]: withCrop(prev[item.id] ?? null, undefined) }));
  };

  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<number | null>(null);
  const distance = () => {
    const [a, b] = [...pointers.current.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  };
  // 縮放時以手指中點為不動點：相對框中心的畫面位置
  const anchorOf = (x: number, y: number) => {
    const r = box.current?.getBoundingClientRect();
    return r ? { x: x - (r.left + r.width / 2), y: y - (r.top + r.height / 2) } : { x: 0, y: 0 };
  };
  const onPointerDown = (e: PointerEvent) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    pinch.current = pointers.current.size === 2 ? distance() : null;
  };
  const onPointerMove = (e: PointerEvent) => {
    const prev = pointers.current.get(e.pointerId);
    if (!prev || frameW <= 0) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 1) {
      set(pan(pw, ph, geometry, current(), frameW, e.clientX - prev.x, e.clientY - prev.y));
    } else if (pointers.current.size === 2 && pinch.current) {
      const now = distance();
      const [a, b] = [...pointers.current.values()];
      if (!a || !b) return;
      const mid = anchorOf((a.x + b.x) / 2, (a.y + b.y) / 2);
      const k = now / pinch.current;
      pinch.current = now;
      const cur = current();
      set(zoomAt(pw, ph, geometry, cur, frameW, cur.zoom * k, mid.x, mid.y));
    }
  };
  const onPointerUp = (e: PointerEvent) => {
    pointers.current.delete(e.pointerId);
    pinch.current = pointers.current.size === 2 ? distance() : null;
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
  const edited = edits[item.id]?.crop !== undefined;

  const imgStyle = {
    width: pw,
    height: ph,
    transform: `translate(${-state.cx * scale}px, ${-state.cy * scale}px) scale(${scale})`,
  };
  const showLarge = large?.id === item.id ? large : null;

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
          aria-label={t('record.photoEdit.frame')}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onWheel={onWheel}
          style={{ width: side, height: side }}
          className="relative shrink-0 touch-none select-none overflow-hidden bg-surface"
        >
          {side > 0 && (
            <>
              {/* 照片本身的大小是原圖的尺寸、用縮放放進框裡；換圖檔時版面不變，位置不會跳 */}
              <img
                src={item.src || undefined}
                alt=""
                draggable={false}
                style={imgStyle}
                className="pointer-events-none absolute left-1/2 top-1/2 max-w-none origin-top-left"
              />
              {showLarge && (
                <img
                  src={showLarge.url}
                  alt=""
                  draggable={false}
                  onLoad={() => setLarge((l) => (l && l.url === showLarge.url ? { ...l, shown: true } : l))}
                  onError={largeFailed}
                  style={{ ...imgStyle, opacity: showLarge.shown ? 1 : 0 }}
                  className="pointer-events-none absolute left-1/2 top-1/2 max-w-none origin-top-left"
                />
              )}
              {/* 固定的裁切框：框外蓋 scrim，框裡有三等分線 */}
              <div
                aria-hidden="true"
                style={{ width: frameW, height: frameH, boxShadow: '0 0 0 999px var(--color-scrim)' }}
                className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 border border-solid border-white/80"
              >
                <span className="absolute inset-y-0 left-1/3 w-px bg-white/40" />
                <span className="absolute inset-y-0 left-2/3 w-px bg-white/40" />
                <span className="absolute inset-x-0 top-1/3 h-px bg-white/40" />
                <span className="absolute inset-x-0 top-2/3 h-px bg-white/40" />
              </div>
            </>
          )}
        </div>
      </div>

      {/* 圓點與兩側的箭頭：只有一張時整列不顯示；第一張沒有往前的箭頭、最後一張沒有往後的，位置留著 */}
      {items.length > 1 && (
        <div className="flex items-center justify-center gap-2 pb-1">
          <IconButton icon="back" label={t('record.photoEdit.prev')} onClick={() => go(-1)} className={index === 0 ? 'invisible' : ''} />
          <div className="min-w-24" role="group" aria-label={t('record.photoEdit.position', { index: index + 1, total: items.length })}>
            <PhotoDots count={items.length} index={index} onSelect={(i) => setCurrentId((items[i] as PhotoItem).id)} />
          </div>
          <IconButton icon="forward" label={t('record.photoEdit.next')} onClick={() => go(1)} className={index === items.length - 1 ? 'invisible' : ''} />
        </div>
      )}

      {page === 'crop' && (
        <div className="flex flex-col items-center gap-1 px-4 pb-[max(env(safe-area-inset-bottom),16px)] pt-2">
          <p className="m-0 text-small text-ink-muted">{t('record.photoEdit.cropHint')}</p>
          <button
            type="button"
            data-press="fill"
            disabled={!edited}
            onClick={reset}
            className="flex min-h-11 items-center gap-1.5 border-0 bg-transparent px-3 text-body text-ink disabled:opacity-40"
          >
            <Icon name="undo" size={20} />
            {t('record.photoEdit.reset')}
          </button>
        </div>
      )}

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
