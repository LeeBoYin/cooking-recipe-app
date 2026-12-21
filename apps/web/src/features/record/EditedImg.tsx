import { useEffect, useState, type ImgHTMLAttributes } from 'react';
import type { PhotoEdit, PhotoRatio } from '../../data/cooks.ts';
import { hasLookEdit, normalizeEdit, viewRect } from '../../photos/photoEdit.ts';
import { CanvasSlot } from './CanvasSlot.tsx';
import { CropImg, hasCropEdit } from './CropImg.tsx';

// 有編輯（裁切或調色）：要畫出編輯後的樣子，不能直接顯示原本的檔案
export const hasPhotoEdit = (edit: PhotoEdit | null | undefined): boolean => hasCropEdit(edit) || hasLookEdit(edit);

// 畫出編輯後的樣子：只有裁切就用 CropImg（不用算像素）；有調色就把露出的那一塊畫成 canvas 並調色。
// 外面的框要 relative overflow-hidden，而且是這篇的比例（viewAspect：外面的框是別的比例時，從裁好的樣子裡置中取一塊）。
// 調色還沒畫好時什麼都不放（外面是 surface 的底），不先閃一下編輯前的樣子。
// id 是照片的 ID（分析的結果用它記住）；maxEdge 是 canvas 的長邊；active 是 false 時不畫、也不佔記憶體（捲出去的）
export function EditedImg({
  id,
  src,
  width,
  height,
  ratio,
  edit,
  viewAspect,
  maxEdge = 1080,
  active = true,
  ...rest
}: {
  id: string;
  src: string;
  width: number;
  height: number;
  ratio: PhotoRatio;
  edit: PhotoEdit | null | undefined;
  viewAspect?: number;
  maxEdge?: number;
  active?: boolean;
} & Omit<ImgHTMLAttributes<HTMLImageElement>, 'src' | 'width' | 'height'>) {
  if (!hasLookEdit(edit)) return <CropImg src={src} width={width} height={height} ratio={ratio} edit={edit} viewAspect={viewAspect} {...rest} />;
  return <LookedCanvas id={id} src={src} width={width} height={height} ratio={ratio} edit={edit} viewAspect={viewAspect} maxEdge={maxEdge} active={active} />;
}

function LookedCanvas({
  id,
  src,
  width,
  height,
  ratio,
  edit,
  viewAspect,
  maxEdge,
  active,
}: {
  id: string;
  src: string;
  width: number;
  height: number;
  ratio: PhotoRatio;
  edit: PhotoEdit | null | undefined;
  viewAspect?: number;
  maxEdge: number;
  active: boolean;
}) {
  const [canvas, setCanvas] = useState<HTMLCanvasElement | null>(null);
  // 讀不到或畫不出來：退回只有裁切的樣子，使用者至少看得到照片
  const [broken, setBroken] = useState(false);
  const e = normalizeEdit(edit);
  const key = e ? `${e.filter}:${e.strength}:${e.crop ? `${e.crop.cx},${e.crop.cy},${e.crop.zoom}` : ''}` : '';
  useEffect(() => {
    setBroken(false);
    if (!active || !src || width <= 0) {
      setCanvas(null);
      return;
    }
    const abort = new AbortController();
    let made: HTMLCanvasElement | null = null;
    let bitmap: ImageBitmap | null = null;
    void (async () => {
      try {
        const look = await import('../../photos/look.ts');
        bitmap = await look.fetchBitmap(src, abort.signal);
        if (abort.signal.aborted) return;
        const analysis = look.analysisFor(id, bitmap);
        const rect = viewRect(width, height, ratio, e?.crop, viewAspect);
        // 圖檔可能比照片的原始尺寸小（1080px、縮圖），區塊換算成圖檔的像素
        const k = bitmap.width / width;
        const region = { x: rect.x * k, y: rect.y * k, width: rect.width * k, height: rect.height * k };
        const out = Math.min(maxEdge, Math.max(region.width, region.height));
        const scale = out / Math.max(region.width, region.height);
        made = look.renderRegion(bitmap, analysis, region, Math.max(1, region.width * scale), Math.max(1, region.height * scale), e?.filter ?? 'original', e?.strength ?? 50);
        if (abort.signal.aborted) return look.releaseCanvas(made);
        setCanvas(made);
      } catch {
        if (!abort.signal.aborted) setBroken(true);
      } finally {
        bitmap?.close();
      }
    })();
    return () => {
      abort.abort();
      setCanvas(null);
      if (made) void import('../../photos/look.ts').then((l) => l.releaseCanvas(made));
    };
    // key 涵蓋了 edit 的內容；e 是從 edit 算出來的，不放進依賴
  }, [active, id, src, width, height, ratio, key, viewAspect, maxEdge]);
  if (broken) return <CropImg src={src} width={width} height={height} ratio={ratio} edit={edit} viewAspect={viewAspect} />;
  return <CanvasSlot canvas={canvas} className="absolute inset-0" />;
}
