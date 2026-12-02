import { useEffect, useRef, useState } from 'react';
import { t } from '../../i18n/index.ts';
import { Button } from '../../ui/Button.tsx';
import { Tag } from '../../ui/Tag.tsx';
import { BottomActionBar } from '../shell/BottomActionBar.tsx';
import { Icon } from '../shell/Icon.tsx';
import { TopBar } from '../shell/SubPage.tsx';
import { MAX_PHOTOS } from './model.ts';
import { openPhotoPicker } from './pickPhotos.ts';
import type { PhotoItem, PhotoStatus } from './usePhotos.ts';

const THUMB = 64;
const GAP = 8;
const LONG_PRESS_MS = 350;

// 5a 整理照片：大圖可以左右滑、一排縮圖長按拖曳排序、✕ 拿掉、最後一格「＋」再加（17 第四節）
export function PhotoStage({
  items,
  statusOf,
  onAdd,
  onRemove,
  onMove,
  onRetry,
  onBack,
  onNext,
}: {
  items: PhotoItem[];
  statusOf: (item: PhotoItem) => PhotoStatus;
  onAdd: (files: File[]) => void;
  onRemove: (id: string) => void;
  onMove: (from: number, to: number) => void;
  onRetry: () => void;
  onBack: () => void;
  onNext: () => void;
}) {
  const [current, setCurrent] = useState(0);
  const pager = useRef<HTMLDivElement>(null);
  const safeCurrent = Math.min(current, Math.max(0, items.length - 1));

  const goTo = (index: number) => {
    setCurrent(index);
    const el = pager.current;
    if (el) el.scrollTo({ left: index * el.clientWidth, behavior: 'smooth' });
  };
  const onScroll = () => {
    const el = pager.current;
    if (el && el.clientWidth > 0) setCurrent(Math.round(el.scrollLeft / el.clientWidth));
  };

  return (
    <section className="pb-24">
      <TopBar title={t('record.photos.title')} onBack={onBack} />
      <div className="relative -mx-4">
        <div
          ref={pager}
          onScroll={onScroll}
          className="flex aspect-square snap-x snap-mandatory overflow-x-auto bg-surface [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {items.map((item, i) => (
            <div key={item.id} className="relative flex size-full shrink-0 snap-center items-center justify-center">
              <img src={item.src} alt="" className="size-full object-contain" draggable={false} />
              <Overlay status={statusOf(item)} onRetry={onRetry} />
              {i === 0 && <Tag kind="cover" className="absolute top-2 left-4">{t('record.photos.cover')}</Tag>}
            </div>
          ))}
        </div>
        {items.length > 0 && (
          <Tag kind="photo" className="absolute top-2 right-4">
            {t('record.photos.position', { index: safeCurrent + 1, total: items.length })}
          </Tag>
        )}
      </div>

      <Thumbs items={items} current={safeCurrent} onSelect={goTo} onRemove={onRemove} onMove={(from, to) => { onMove(from, to); setCurrent(to); }} onAdd={onAdd} />

      <div className="mt-2 flex justify-between text-small text-ink-muted">
        <span>{t('record.photos.hint')}</span>
        <span>{t('record.photos.count', { count: items.length, max: MAX_PHOTOS })}</span>
      </div>

      <BottomActionBar
        primary={<Button disabled={items.length === 0} onClick={onNext}>{t('record.photos.next')}</Button>}
      />
    </section>
  );
}

function Overlay({ status, onRetry }: { status: PhotoStatus; onRetry: () => void }) {
  if (status === 'ready') return null;
  return (
    <div className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-2 bg-scrim px-3 py-1.5 text-caption text-white">
      {status === 'failed' ? (
        <>
          <span>{t('record.photos.failed')}</span>
          <button type="button" onClick={onRetry} className="min-h-8 border-0 bg-transparent font-bold text-white underline">
            {t('record.photos.retry')}
          </button>
        </>
      ) : (
        <span>{status === 'processing' ? t('record.photos.processing') : t('record.photos.uploading')}</span>
      )}
    </div>
  );
}

function Thumbs({
  items,
  current,
  onSelect,
  onRemove,
  onMove,
  onAdd,
}: {
  items: PhotoItem[];
  current: number;
  onSelect: (i: number) => void;
  onRemove: (id: string) => void;
  onMove: (from: number, to: number) => void;
  onAdd: (files: File[]) => void;
}) {
  const row = useRef<HTMLDivElement>(null);
  const press = useRef<{ timer: number; x: number; y: number; index: number; pointerId: number } | null>(null);
  const [dragging, setDragging] = useState<number | null>(null);
  const dragRef = useRef<number | null>(null);
  dragRef.current = dragging;

  // 拖曳中要擋掉頁面捲動；touchmove 要用 non-passive 才擋得住
  useEffect(() => {
    const el = row.current;
    if (!el) return;
    const block = (e: TouchEvent) => { if (dragRef.current !== null) e.preventDefault(); };
    el.addEventListener('touchmove', block, { passive: false });
    return () => el.removeEventListener('touchmove', block);
  }, []);

  const cancelPress = () => {
    if (press.current) window.clearTimeout(press.current.timer);
    press.current = null;
  };

  const onPointerDown = (e: React.PointerEvent, index: number) => {
    if ((e.target as HTMLElement).closest('[data-remove]')) return;
    const { clientX: x, clientY: y, pointerId } = e;
    const target = e.currentTarget;
    const timer = window.setTimeout(() => {
      setDragging(index);
      dragRef.current = index;
      try { target.setPointerCapture(pointerId); } catch { /* 已經放開 */ }
      navigator.vibrate?.(10);
    }, LONG_PRESS_MS);
    press.current = { timer, x, y, index, pointerId };
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const p = press.current;
    if (dragRef.current === null) {
      // 還沒長按就移動太多：是在捲動，不是拖曳
      if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 8) cancelPress();
      return;
    }
    const el = row.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const slot = Math.floor((e.clientX - rect.left + el.scrollLeft) / (THUMB + GAP));
    const to = Math.min(Math.max(slot, 0), items.length - 1);
    if (to !== dragRef.current) {
      onMove(dragRef.current, to);
      setDragging(to);
      dragRef.current = to;
    }
  };

  const onPointerEnd = () => {
    cancelPress();
    setDragging(null);
    dragRef.current = null;
  };

  return (
    <div ref={row} className="mt-3 flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {items.map((item, i) => (
        <div
          key={item.id}
          onPointerDown={(e) => onPointerDown(e, i)}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerEnd}
          onPointerCancel={onPointerEnd}
          onContextMenu={(e) => e.preventDefault()}
          className={`relative size-16 shrink-0 select-none ${dragging === i ? 'z-10 scale-110 opacity-90 shadow-lg' : ''}`}
        >
          <button
            type="button"
            aria-label={t('record.photos.select', { index: i + 1 })}
            aria-current={i === current}
            onClick={() => dragging === null && onSelect(i)}
            className={`size-full overflow-hidden rounded-thumb bg-surface p-0 [-webkit-touch-callout:none] ${i === current ? 'border-2 border-solid border-ink' : 'border-0'}`}
          >
            <img src={item.src} alt="" draggable={false} className="size-full object-cover" />
          </button>
          <button
            type="button"
            data-remove
            aria-label={t('record.photos.remove', { index: i + 1 })}
            onClick={() => onRemove(item.id)}
            className="absolute -top-1.5 -right-1.5 flex size-6 items-center justify-center rounded-full border-0 bg-ink text-surface before:absolute before:-inset-2.5 before:content-['']"
          >
            <Icon name="close" size={14} />
          </button>
        </div>
      ))}
      {items.length < MAX_PHOTOS && (
        <button
          type="button"
          aria-label={t('record.photos.add')}
          onClick={() => openPhotoPicker(onAdd)}
          className="flex size-16 shrink-0 items-center justify-center rounded-thumb border-2 border-dashed border-line bg-transparent text-ink-muted"
        >
          <Icon name="plus" size={24} />
        </button>
      )}
    </div>
  );
}
