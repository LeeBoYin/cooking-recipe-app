import { useEffect, useRef, useState } from 'react';
import type { PhotoFilter, PhotoRatio } from '../../data/cooks.ts';
import type { PhotoAnalysis } from '../../photos/filter.ts';
import { PHOTO_FILTERS, viewRect, type EditCrop } from '../../photos/photoEdit.ts';
import { hasStrength } from '../../photos/lookEdits.ts';

// 編輯畫面的調色預覽（17 第五節〈編輯照片〉、04 ADR-06 第 6 點）：
// - 大圖疊兩層：下面是「自動」（校正做滿）、上面是該濾鏡強度 100，用上面那層的透明度表示強度，拉的時候不重算像素。
// - 六格濾鏡預覽：目前這張裁切後置中取方形、強度 50。
// 同一時間只留目前這張的一份 ImageBitmap（放大換成大圖時換成大圖的那份），用完就釋放；
// 運算的檔案到打開編輯畫面才載入。
const LAYER_EDGE = 1600;

export type Layers = { id: string; filter: PhotoFilter; auto: HTMLCanvasElement; styled: HTMLCanvasElement | null };
export type Tiles = { id: string; canvases: Record<PhotoFilter, HTMLCanvasElement> };

type Source = { id: string; url: string; bitmap: ImageBitmap; analysis: PhotoAnalysis };
type LookModule = typeof import('../../photos/look.ts');

export function useLookLayers({
  id,
  src,
  largeUrl,
  filter,
  width,
  height,
  ratio,
  crop,
  wantTiles,
}: {
  id: string;
  src: string;
  largeUrl: string | null;
  filter: PhotoFilter;
  width: number;
  height: number;
  ratio: PhotoRatio;
  crop: EditCrop | undefined;
  wantTiles: boolean;
}) {
  const [layers, setLayers] = useState<Layers | null>(null);
  const [tiles, setTiles] = useState<Tiles | null>(null);
  const [source, setSource] = useState<Source | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [mod, setMod] = useState<LookModule | null>(null);
  const sourceRef = useRef<Source | null>(null);
  const layersRef = useRef<Layers | null>(null);
  const tilesRef = useRef<Tiles | null>(null);
  const modRef = useRef<LookModule | null>(null);
  const url = largeUrl ?? src;

  // 運算的檔案先載好（只載一次）
  useEffect(() => {
    let alive = true;
    void import('../../photos/look.ts').then((m) => {
      modRef.current = m;
      if (alive) setMod(m);
    });
    return () => {
      alive = false;
    };
  }, []);

  // ── 圖：換張就放掉舊的；同一張換成大圖時，新的載好才換 ──
  useEffect(() => {
    if (!mod || !url) return;
    if (sourceRef.current && sourceRef.current.id !== id) {
      sourceRef.current.bitmap.close();
      sourceRef.current = null;
      setSource(null);
    }
    if (sourceRef.current?.url === url) return;
    const abort = new AbortController();
    void (async () => {
      try {
        const bitmap = await mod.fetchBitmap(url, abort.signal);
        if (abort.signal.aborted) {
          bitmap.close();
          return;
        }
        const prev = sourceRef.current;
        const next = { id, url, bitmap, analysis: mod.analysisFor(id, bitmap) };
        sourceRef.current = next;
        setSource(next);
        setFailed(null);
        // 同一張的 1080px 換掉了：舊的放掉（畫面上的 canvas 是畫好的，不受影響）
        if (prev && prev.bitmap !== bitmap) prev.bitmap.close();
      } catch {
        if (!abort.signal.aborted) setFailed(id);
      }
    })();
    return () => abort.abort();
  }, [mod, id, url]);

  // ── 大圖的兩層 ──
  useEffect(() => {
    if (!mod || !source || source.id !== id) return;
    const prev = layersRef.current;
    if (filter === 'original') {
      layersRef.current = null;
      setLayers(null);
      if (prev) {
        mod.releaseCanvas(prev.auto);
        mod.releaseCanvas(prev.styled);
      }
      return;
    }
    // 「自動」那一層同一張圖只畫一次，換濾鏡時沿用
    const keepAuto = prev && prev.id === id && prev.auto.width > 0 && sourceRef.current === source && autoOf.get(prev.auto) === source;
    const auto = keepAuto ? prev.auto : mod.renderLayer(source.bitmap, source.analysis, 'auto', LAYER_EDGE);
    autoOf.set(auto, source);
    const styled = hasStrength(filter) ? mod.renderLayer(source.bitmap, source.analysis, filter, LAYER_EDGE) : null;
    const next: Layers = { id, filter, auto, styled };
    layersRef.current = next;
    setLayers(next);
    if (prev) {
      if (prev.auto !== auto) mod.releaseCanvas(prev.auto);
      mod.releaseCanvas(prev.styled);
    }
  }, [mod, source, id, filter]);

  // ── 六格濾鏡預覽 ──
  const cropKey = crop ? `${crop.cx},${crop.cy},${crop.zoom}` : '';
  const sourceId = source?.id;
  useEffect(() => {
    const src2 = sourceRef.current;
    if (!mod || !wantTiles || !src2 || src2.id !== id || width <= 0) return;
    const rect = viewRect(width, height, ratio, crop, 1);
    const k = src2.bitmap.width / width;
    const region = { x: rect.x * k, y: rect.y * k, width: rect.width * k, height: rect.height * k };
    const canvases = Object.fromEntries(
      PHOTO_FILTERS.map((f) => [f, mod.renderRegion(src2.bitmap, src2.analysis, region, mod.TILE_PX, mod.TILE_PX, f, 50)]),
    ) as Record<PhotoFilter, HTMLCanvasElement>;
    const prev = tilesRef.current;
    const next = { id, canvases };
    tilesRef.current = next;
    setTiles(next);
    if (prev) Object.values(prev.canvases).forEach((c) => mod.releaseCanvas(c));
    // crop 的內容已經在 cropKey；source 的 id 變了（載好另一張）才重算，換成大圖不重算
  }, [mod, wantTiles, id, sourceId, width, height, ratio, cropKey]);

  // 離開編輯畫面：全部放掉
  useEffect(
    () => () => {
      sourceRef.current?.bitmap.close();
      sourceRef.current = null;
      const m = modRef.current;
      const l = layersRef.current;
      const t = tilesRef.current;
      layersRef.current = null;
      tilesRef.current = null;
      if (m && l) {
        m.releaseCanvas(l.auto);
        m.releaseCanvas(l.styled);
      }
      if (m && t) Object.values(t.canvases).forEach((c) => m.releaseCanvas(c));
    },
    [],
  );

  return {
    layers: layers?.id === id ? layers : null,
    tiles: tiles?.id === id ? tiles : null,
    failed: failed === id,
  };
}

// 哪一層「自動」是用哪一份圖畫的：換成大圖後要重畫
const autoOf = new WeakMap<HTMLCanvasElement, Source>();
