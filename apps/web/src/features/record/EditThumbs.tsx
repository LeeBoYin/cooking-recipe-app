import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import type { PhotoRatio } from '../../data/cooks.ts';
import { t } from '../../i18n/index.ts';
import type { PhotoAnalysis } from '../../photos/filter.ts';
import { draftOf, toEdit, type Drafts, type EditDraft } from '../../photos/lookEdits.ts';
import { viewRect } from '../../photos/photoEdit.ts';
import { dotIndexFromX } from '../../ui/photoDots.ts';
import { vibrate } from '../../ui/vibrate.ts';
import { CropImg } from './CropImg.tsx';
import type { PhotoItem } from './usePhotos.ts';

// 編輯照片的縮圖列（17 第五節〈編輯照片〉）：每張都是調色與裁切後的樣子，點一下或按著左右滑換照片。
// 整排一定放得下（張數多時每張縮小），不用捲動，所以手指一放上去就能滑，不用先停留。
const BASE_EDGE = 320; // 每張只留這麼小的一份來畫：放大 2 倍再取方形也夠 36px 的格子用
const THUMB_PX = 72; // 36px 的 2 倍
const MOVE_SLOP = 8;
const UNTOUCHED = draftOf(null); // 打開編輯畫面後才處理好的照片，還沒有自己的調整

type LookModule = typeof import('../../photos/look.ts');
type Base = { src: string; bitmap: ImageBitmap; analysis: PhotoAnalysis };

// 一張一張載入、縮小後就放掉原本的：同一時間只有一張 1080px 的在記憶體裡。
// 縮小的那份很便宜，之後調色、裁切都直接重畫，拖拉桿時也跟得上
function useThumbBases(items: PhotoItem[]) {
  const [mod, setMod] = useState<LookModule | null>(null);
  const [bases, setBases] = useState<Readonly<Record<string, Base>>>({});
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set());
  const made = useRef(new Map<string, Base>());
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const key = items.map((p) => `${p.id} ${p.src}`).join('\n');

  useEffect(() => {
    const abort = new AbortController();
    void (async () => {
      const list = itemsRef.current;
      let look: LookModule;
      try {
        look = await import('../../photos/look.ts');
      } catch {
        if (!abort.signal.aborted) setFailed(new Set(list.map((p) => p.id)));
        return;
      }
      if (abort.signal.aborted) return;
      setMod(look);
      for (const { id, src } of list) {
        if (!src || made.current.has(id)) continue;
        try {
          const full = await look.fetchBitmap(src, abort.signal);
          let bitmap: ImageBitmap;
          let analysis: PhotoAnalysis;
          try {
            if (abort.signal.aborted) return;
            analysis = look.analysisFor(id, full);
            const small = look.renderLayer(full, analysis, 'original', BASE_EDGE);
            try {
              bitmap = await createImageBitmap(small);
            } finally {
              look.releaseCanvas(small);
            }
          } finally {
            full.close();
          }
          if (abort.signal.aborted) {
            bitmap.close();
            return;
          }
          const base = { src, bitmap, analysis };
          made.current.set(id, base);
          setBases((b) => ({ ...b, [id]: base }));
        } catch {
          if (abort.signal.aborted) return;
          setFailed((f) => new Set(f).add(id));
        }
      }
    })();
    return () => abort.abort();
  }, [key]);

  useEffect(() => {
    const all = made.current;
    return () => {
      all.forEach((b) => b.bitmap.close());
      all.clear();
    };
  }, []);

  return { mod, bases, failed };
}

export function EditThumbs({
  items,
  drafts,
  index,
  ratio,
  onSelect,
}: {
  items: PhotoItem[];
  drafts: Drafts;
  index: number;
  ratio: PhotoRatio;
  onSelect: (index: number) => void;
}) {
  const { mod, bases, failed } = useThumbBases(items);
  const row = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; x: number; last: number } | null>(null);
  const moved = useRef(false); // 這一次按下有滑動過：放開後的 click 不能又跳回起點那張

  const at = (x: number) => {
    const r = row.current?.getBoundingClientRect();
    return r ? dotIndexFromX(x, r.left, r.width, items.length) : index;
  };
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (drag.current || e.button !== 0) return;
    moved.current = false;
    e.currentTarget.setPointerCapture(e.pointerId);
    const i = at(e.clientX);
    drag.current = { id: e.pointerId, x: e.clientX, last: i };
    if (i !== index) onSelect(i);
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    if (!moved.current && Math.abs(e.clientX - d.x) <= MOVE_SLOP) return; // 點一下時手指的小抖動不算
    moved.current = true;
    const i = at(e.clientX);
    if (i === d.last) return;
    d.last = i;
    vibrate(8);
    onSelect(i);
  };
  const onPointerEnd = (e: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.id !== e.pointerId) return;
    drag.current = null;
    // click 緊接在放開之後；之後用鍵盤按的不受影響
    window.setTimeout(() => {
      if (!drag.current) moved.current = false;
    });
  };

  return (
    <div className="flex justify-center px-4">
      <div
        ref={row}
        role="group"
        aria-label={t('record.photoEdit.position', { index: index + 1, total: items.length })}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onContextMenu={(e) => e.preventDefault()}
        // 一張一格：最寬 42px（36px 的圖加左右各 3px），放不下時平均縮小
        style={{ maxWidth: items.length * 42 }}
        className="flex h-11 w-full touch-none select-none [-webkit-touch-callout:none]"
      >
        {items.map((item, i) => (
          <button
            key={item.id}
            type="button"
            aria-label={t('record.photoEdit.select', { index: i + 1 })}
            aria-current={i === index}
            onClick={() => {
              if (!moved.current) onSelect(i);
            }}
            className="flex min-w-0 flex-1 items-center border-0 bg-transparent px-[3px] py-0"
          >
            <span className={`relative block aspect-square w-full overflow-hidden rounded-[6px] bg-surface ${i === index ? 'outline outline-2 outline-ink' : ''}`}>
              {failed.has(item.id) && !bases[item.id] ? (
                <CropImg src={item.src} width={item.width} height={item.height} ratio={ratio} edit={toEdit(drafts[item.id])} viewAspect={1} alt="" draggable={false} />
              ) : (
                <Thumb mod={mod} base={bases[item.id]} item={item} draft={drafts[item.id] ?? UNTOUCHED} ratio={ratio} />
              )}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

function Thumb({ mod, base, item, draft, ratio }: { mod: LookModule | null; base: Base | undefined; item: PhotoItem; draft: EditDraft; ratio: PhotoRatio }) {
  const host = useRef<HTMLSpanElement>(null);
  const shown = useRef<HTMLCanvasElement | null>(null);
  const { width, height } = item;
  // 新的畫好才換掉舊的，中間不會空一格
  useLayoutEffect(() => {
    if (!mod || !base || !host.current || width <= 0) return;
    const rect = viewRect(width, height, ratio, draft.crop, 1);
    const k = base.bitmap.width / width;
    const region = { x: rect.x * k, y: rect.y * k, width: rect.width * k, height: rect.height * k };
    const canvas = mod.renderRegion(base.bitmap, base.analysis, region, THUMB_PX, THUMB_PX, draft.filter, draft.strength);
    canvas.style.cssText = 'display:block;width:100%;height:100%';
    host.current.replaceChildren(canvas);
    mod.releaseCanvas(shown.current);
    shown.current = canvas;
  }, [mod, base, draft, width, height, ratio]);
  useEffect(
    () => () => {
      // 離開時把 canvas 的記憶體還回去（iPhone 對 canvas 的總量有上限）
      if (shown.current) shown.current.width = shown.current.height = 0;
      shown.current = null;
    },
    [],
  );
  return <span ref={host} aria-hidden="true" className="absolute inset-0" />;
}
