import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { PHOTO_RATIOS, type PhotoEdit, type PhotoRatio } from '../../data/cooks.ts';
import { t } from '../../i18n/index.ts';
import { photoFrameRatio } from '../../data/photoHints.ts';
import { ratioFrame } from '../../photos/ratio.ts';
import { Spinner } from '../../ui/Spinner.tsx';
import { Tabs } from '../../ui/Tabs.tsx';
import { Tag } from '../../ui/Tag.tsx';
import { Icon } from '../shell/Icon.tsx';
import { EditedImg, hasPhotoEdit } from './EditedImg.tsx';
import { PhotoEditScreen, type EditPage, type OpenLarge } from './PhotoEditScreen.tsx';
import { MAX_PHOTOS } from './model.ts';
import { autoScrollSpeed, dropSlot, previewOrder, resolveCurrent, slotShift, STEP } from './photoDrag.ts';
import { openPhotoPicker } from './pickPhotos.ts';
import { COVER_FADE, statusText, ThumbStatus } from './PhotoStatusMark.tsx';
import type { PhotoItem, PhotoStatus } from './usePhotos.ts';

const LONG_PRESS_MS = 350;
const SETTLE_MS = 150;

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
const SLIDE_MS = 200; // 點縮圖時大圖滑過去的時間

export type PhotoEditorProps = {
  items: PhotoItem[];
  // 一打開大圖停在哪張；沒給就是第一張
  startId?: string | null;
  statusOf: (item: PhotoItem) => PhotoStatus;
  onAdd: (files: File[]) => void;
  onRemove: (id: string) => void;
  onMove: (from: number, to: number) => void;
  onRetry: () => void;
  // 這篇照片的比例；null 是沒選過比例的舊紀錄：三段都不選，大圖照現在發佈的樣子
  ratio: PhotoRatio | null;
  onRatio: (ratio: PhotoRatio) => void;
  // 編輯照片按「完成」：有改的照片（null 是回到沒編輯過）
  onEdits: (changes: Map<string, PhotoEdit | null>) => void;
  // 編輯畫面放大時換上最大的那個檔
  openLarge: OpenLarge;
  // 儲存中：照片與比例都不能改
  locked?: boolean;
};

// 整理照片的主體：大圖可以左右滑、一排縮圖長按拖曳排序、✕ 拿掉、最後一格「＋」再加（17 第四節、第五節）；
// 大圖右下角「編輯」進全螢幕的編輯畫面（裁切的位置）。
// 發紀錄的第一步（PhotoStage）與編輯紀錄（CookPage 的 EditView）共用。
export function PhotoEditor({
  items,
  startId,
  statusOf,
  onAdd,
  onRemove,
  onMove,
  onRetry,
  ratio,
  onRatio,
  onEdits,
  openLarge,
  locked = false,
}: PhotoEditorProps) {
  // 沒選過比例的舊紀錄：大圖照現在發佈的樣子（第一張的比例夾在 4:5～1.91:1，每張都照這個框置中裁）；
  // 第一張還沒轉好、不知道長寬就先原樣顯示
  const first = items[0];
  const frame = ratio ? ratioFrame(ratio) : first && first.width > 0 && first.height > 0 ? ratioFrame(photoFrameRatio(first.width / first.height)) : null;
  // 目前這張用照片 ID 記；拖曳中 previewIds 是還沒定案的順序，大圖跟著它排
  const [currentId, setCurrentId] = useState<string | null>(startId ?? items[0]?.id ?? null);
  const [previewIds, setPreviewIds] = useState<string[] | null>(null);
  // 編輯畫面開在哪一頁；null 是沒打開
  const [editing, setEditing] = useState<EditPage | null>(null);
  const pager = useRef<HTMLDivElement>(null);
  const lastIndex = useRef(0);
  const smooth = useRef(false);
  // 點縮圖的捲動動畫（0 是沒在播）；播的時候不用捲動位置改目前這張，不然選取框會先跳回舊的
  const raf = useRef(0);

  const shown = previewIds
    ? previewIds.map((id) => items.find((p) => p.id === id)).filter((p): p is PhotoItem => !!p)
    : items;
  const ids = shown.map((p) => p.id);
  const safeId = resolveCurrent(ids, currentId, lastIndex.current);
  const safeIndex = safeId ? ids.indexOf(safeId) : -1;
  if (safeIndex >= 0) lastIndex.current = safeIndex;
  const current = shown[safeIndex];

  // 停掉動畫、把吸附開回來
  const stopScroll = () => {
    cancelAnimationFrame(raf.current);
    raf.current = 0;
    if (pager.current) pager.current.style.scrollSnapType = '';
  };
  useEffect(() => () => cancelAnimationFrame(raf.current), []);

  // 瀏覽器的平滑捲動不能調速度，自己播；播的時候關掉吸附，不然每一格位置都會被拉回去
  const slideTo = (el: HTMLDivElement, left: number) => {
    const from = el.scrollLeft;
    const start = performance.now();
    el.style.scrollSnapType = 'none';
    const step = (now: number) => {
      const k = Math.min(Math.max((now - start) / SLIDE_MS, 0), 1);
      el.scrollLeft = from + (left - from) * (1 - Math.pow(1 - k, 3));
      if (k < 1) raf.current = requestAnimationFrame(step);
      else stopScroll();
    };
    raf.current = requestAnimationFrame(step);
  };

  // 順序或目前這張變了：大圖直接跳到那張的位置（點縮圖才播捲動）
  const idsKey = ids.join(',');
  useLayoutEffect(() => {
    const el = pager.current;
    if (!el || safeIndex < 0 || el.clientWidth === 0) return;
    const animate = smooth.current;
    smooth.current = false;
    stopScroll();
    if (Math.round(el.scrollLeft / el.clientWidth) === safeIndex) return;
    const left = safeIndex * el.clientWidth;
    if (animate && !reducedMotion()) slideTo(el, left);
    else el.scrollTo({ left, behavior: 'instant' });
  }, [idsKey, safeId, safeIndex]);

  const goTo = (id: string) => {
    smooth.current = true;
    setCurrentId(id);
  };
  const onScroll = () => {
    const el = pager.current;
    if (previewIds || !el || el.clientWidth === 0) return;
    if (raf.current) return;
    const id = ids[Math.round(el.scrollLeft / el.clientWidth)];
    if (id) setCurrentId(id);
  };

  return (
    <>
      <div className="relative -mx-4">
        <div
          ref={pager}
          onScroll={onScroll}
          // 自己滑大圖：打斷點縮圖的捲動，目前這張重新跟著手指
          onPointerDown={stopScroll}
          onWheel={stopScroll}
          className="flex aspect-square snap-x snap-mandatory overflow-x-auto bg-surface [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {shown.map((item, i) => (
            <div key={item.id} className="relative flex size-full shrink-0 snap-center items-center justify-center">
              {frame ? (
                // 大圖就是發佈後的樣子：照選的比例置中裁，換比例時框用 200ms 變形（17 第五節〈照片的比例〉）
                <div
                  className="relative shrink-0 overflow-hidden transition-[width,height] duration-200 motion-reduce:transition-none"
                  style={{ width: `${frame.width}%`, height: `${frame.height}%` }}
                >
                  {/* 裁切過的畫出編輯後的樣子；還沒畫好時是 surface 的底 */}
                  {ratio && item.width > 0 && hasPhotoEdit(item.edit) ? (
                    <EditedImg id={item.id} src={item.src} width={item.width} height={item.height} ratio={ratio} edit={item.edit} active={Math.abs(i - safeIndex) <= 1} />
                  ) : (
                    <img src={item.src} alt="" className="size-full object-cover" draggable={false} />
                  )}
                </div>
              ) : (
                <img src={item.src} alt="" className="size-full object-contain" draggable={false} />
              )}
              <Overlay status={statusOf(item)} onRetry={onRetry} />
              {i === 0 && <Tag kind="cover" className="absolute top-2 left-4">{t('record.photos.cover')}</Tag>}
            </div>
          ))}
        </div>
        {shown.length > 0 && (
          <Tag kind="photo" className="absolute top-2 right-4">
            {t('record.photos.position', { index: safeIndex + 1, total: shown.length })}
          </Tag>
        )}
        {/* 照片處理好才出現；要有比例（沒選過比例的舊紀錄先選比例）。拖曳排序時先不放 */}
        {ratio && !locked && !previewIds && current?.processed && (
          <div className="absolute right-3 bottom-1 flex gap-2">
            {([['color', 'sliders'], ['crop', 'crop']] as const).map(([page, icon]) => (
              <button
                key={page}
                type="button"
                data-press="fill"
                onClick={() => setEditing(page)}
                className="flex min-h-11 items-center gap-1.5 rounded-full border-0 bg-bg/75 px-3 text-small text-ink"
              >
                <Icon name={icon} size={18} />
                {t(`record.photoEdit.page.${page}`)}
              </button>
            ))}
          </div>
        )}
      </div>
      {editing && ratio && current && (
        <PhotoEditScreen
          items={items.filter((p) => p.processed && p.width > 0)}
          startId={current.id}
          startPage={editing}
          ratio={ratio}
          openLarge={openLarge}
          onCancel={() => setEditing(null)}
          onDone={(changes) => {
            setEditing(null);
            onEdits(changes);
          }}
        />
      )}

      <Thumbs
        items={items}
        currentId={safeId}
        statusOf={statusOf}
        onSelect={goTo}
        onRemove={onRemove}
        onDragStart={setCurrentId}
        onPreview={setPreviewIds}
        onMove={onMove}
        onAdd={onAdd}
      />

      <div className="mt-2 flex justify-between text-small text-ink-muted">
        <span>{t('record.photos.hint')}</span>
        <span>{t('record.photos.count', { count: items.length, max: MAX_PHOTOS })}</span>
      </div>

      <div className={`mx-auto mt-4 w-72 ${locked ? 'pointer-events-none opacity-50' : ''}`}>
        <Tabs
          variant="segmented"
          label={t('record.photos.ratio')}
          value={ratio}
          onChange={onRatio}
          items={PHOTO_RATIOS.map((id) => ({
            id,
            label: t(`record.photos.ratio.${id}`),
            icon: id === 'tall' ? 'ratioTall' : id === 'square' ? 'ratioSquare' : 'ratioWide',
          }))}
        />
      </div>
    </>
  );
}

function Overlay({ status, onRetry }: { status: PhotoStatus; onRetry: () => void }) {
  return (
    <div className={`flex flex-col items-center justify-center gap-2 text-caption ${COVER_FADE} ${status === 'ready' ? 'invisible opacity-0' : ''}`}>
      {status === 'failed' ? (
        <>
          <span>{statusText(status)}</span>
          <button type="button" onClick={onRetry} className="min-h-11 border-0 bg-transparent font-bold text-white underline">
            {t('record.photos.retry')}
          </button>
        </>
      ) : status !== 'ready' && (
        <>
          <Spinner className="size-10 border-[3px]" />
          <span>{statusText(status)}</span>
        </>
      )}
    </div>
  );
}

type Drag = { id: string; from: number; to: number; dx: number; settling: boolean };

function Thumbs({
  items,
  currentId,
  statusOf,
  onSelect,
  onRemove,
  onDragStart,
  onPreview,
  onMove,
  onAdd,
}: {
  items: PhotoItem[];
  currentId: string | null;
  statusOf: (item: PhotoItem) => PhotoStatus;
  onSelect: (id: string) => void;
  onRemove: (id: string) => void;
  onDragStart: (id: string) => void;
  onPreview: (ids: string[] | null) => void;
  onMove: (from: number, to: number) => void;
  onAdd: (files: File[]) => void;
}) {
  const row = useRef<HTMLDivElement>(null);
  const press = useRef<{ timer: number; x: number; y: number } | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  dragRef.current = drag;
  // 一打開目前這張可能在縮圖列的畫面外：捲到看得到
  useLayoutEffect(() => {
    const el = row.current;
    const thumb = el?.children[items.findIndex((p) => p.id === currentId)];
    if (!el || !thumb) return;
    const box = el.getBoundingClientRect();
    const at = thumb.getBoundingClientRect();
    el.scrollLeft += at.left + at.width / 2 - (box.left + box.width / 2);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const lastX = useRef(0);
  const startX = useRef(0); // 開始拖時手指在縮圖列內容裡的位置
  const suppressClick = useRef(false);
  const itemsRef = useRef(items);
  itemsRef.current = items;

  // 拖曳中要擋掉頁面捲動；touchmove 要用 non-passive 才擋得住
  useEffect(() => {
    const el = row.current;
    if (!el) return;
    const block = (e: TouchEvent) => { if (dragRef.current) e.preventDefault(); };
    el.addEventListener('touchmove', block, { passive: false });
    return () => el.removeEventListener('touchmove', block);
  }, []);

  const cancelPress = () => {
    if (press.current) window.clearTimeout(press.current.timer);
    press.current = null;
  };

  // 依手指目前的位置算出縮圖的位移與落點
  const update = () => {
    const d = dragRef.current;
    const el = row.current;
    if (!d || d.settling || !el) return;
    const dx = lastX.current - el.getBoundingClientRect().left + el.scrollLeft - startX.current;
    const to = dropSlot(d.from, dx, itemsRef.current.length);
    if (to !== d.to) onPreview(previewOrder(itemsRef.current.map((p) => p.id), d.from, to));
    const next = { ...d, dx, to };
    dragRef.current = next;
    setDrag(next);
  };

  // 拖曳中：靠近左右邊緣時自動捲動
  const dragging = drag !== null && !drag.settling;
  useEffect(() => {
    if (!dragging) return;
    let raf = 0;
    const tick = () => {
      const el = row.current;
      if (el) {
        const rect = el.getBoundingClientRect();
        const speed = autoScrollSpeed(lastX.current, rect.left, rect.right);
        if (speed !== 0) {
          el.scrollLeft += speed;
          update();
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dragging]);

  const startDrag = (index: number) => {
    const el = row.current;
    const item = itemsRef.current[index];
    if (!el || !item) return;
    startX.current = lastX.current - el.getBoundingClientRect().left + el.scrollLeft;
    suppressClick.current = true;
    const d: Drag = { id: item.id, from: index, to: index, dx: 0, settling: false };
    dragRef.current = d;
    setDrag(d);
    onDragStart(item.id);
    onPreview(itemsRef.current.map((p) => p.id));
    navigator.vibrate?.(10);
  };

  const onPointerDown = (e: React.PointerEvent, index: number) => {
    if ((e.target as HTMLElement).closest('[data-remove]') || dragRef.current) return;
    const { clientX: x, clientY: y, pointerId } = e;
    const target = e.currentTarget;
    lastX.current = x;
    const timer = window.setTimeout(() => {
      press.current = null;
      try { target.setPointerCapture(pointerId); } catch { /* 已經放開 */ }
      startDrag(index);
    }, LONG_PRESS_MS);
    press.current = { timer, x, y };
  };

  const onPointerMove = (e: React.PointerEvent) => {
    lastX.current = e.clientX;
    const p = press.current;
    if (!dragRef.current) {
      // 還沒長按就移動太多：是在捲動，不是拖曳
      if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 8) cancelPress();
      return;
    }
    update();
  };

  // 放開：縮圖滑進空位，這時才定案順序
  const onPointerEnd = () => {
    cancelPress();
    const d = dragRef.current;
    if (!d || d.settling) return;
    const settled = { ...d, dx: (d.to - d.from) * STEP, settling: true };
    dragRef.current = settled;
    setDrag(settled);
    const finish = () => {
      if (d.to !== d.from) onMove(d.from, d.to);
      onPreview(null);
      dragRef.current = null;
      setDrag(null);
      window.setTimeout(() => { suppressClick.current = false; }, 50);
    };
    if (reducedMotion()) finish();
    else window.setTimeout(finish, SETTLE_MS);
  };

  const animate = !reducedMotion();

  return (
    <div ref={row} className="mt-1 flex touch-pan-x gap-3 overflow-x-auto overflow-y-hidden pt-2 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {items.map((item, i) => {
        const isDragged = drag?.id === item.id;
        let style: React.CSSProperties | undefined;
        if (drag && isDragged) {
          style = {
            transform: `translateX(${drag.dx}px) scale(1.1)`,
            transition: drag.settling && animate ? `transform ${SETTLE_MS}ms ease-out` : 'none',
          };
        } else if (drag) {
          style = {
            transform: `translateX(${slotShift(i, drag.from, drag.to) * STEP}px)`,
            transition: animate ? `transform ${SETTLE_MS}ms ease-out` : 'none',
          };
        }
        return (
          <div
            key={item.id}
            style={style}
            onPointerDown={(e) => onPointerDown(e, i)}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerEnd}
            onPointerCancel={onPointerEnd}
            onContextMenu={(e) => e.preventDefault()}
            className={`relative size-22 shrink-0 select-none [-webkit-touch-callout:none] ${isDragged ? 'z-10 shadow-lg' : ''}`}
          >
            <button
              type="button"
              aria-label={t('record.photos.select', { index: i + 1 })}
              aria-current={item.id === currentId}
              onClick={() => { if (!suppressClick.current) onSelect(item.id); }}
              // 選取框疊在圖片上，不佔版面，切換時圖片不會縮放
              className={`relative size-full overflow-hidden rounded-thumb border-0 bg-surface p-0 [-webkit-touch-callout:none] ${item.id === currentId ? "after:pointer-events-none after:absolute after:inset-0 after:rounded-thumb after:border-[3px] after:border-solid after:border-brand after:content-['']" : ''}`}
            >
              <img src={item.src} alt="" draggable={false} className="size-full object-cover" />
              <ThumbStatus status={statusOf(item)} />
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
        );
      })}
      {items.length < MAX_PHOTOS && (
        <button
          type="button"
          aria-label={t('record.photos.add')}
          onClick={() => openPhotoPicker(onAdd)}
          className="flex size-22 shrink-0 items-center justify-center rounded-thumb border-2 border-dashed border-line bg-transparent text-ink-muted"
        >
          <Icon name="plus" size={24} />
        </button>
      )}
    </div>
  );
}
