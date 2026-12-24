// 「拼一張」與「做成圖卡」共用的狀態：尺寸記憶、重畫、照片解碼、換排法。
import { useEffect, useRef, useState } from 'react';
import { signPhotoUrls } from '../../data/photos.ts';
import { t } from '../../i18n/index.ts';
import { SIZE_KEY, readCardSize } from './cardSize.ts';
import { loadBitmap, type PhotoSource } from './draw.ts';
import type { CardSize } from './model.ts';

// 尺寸記在手機
export function useCardSize(): [CardSize, (s: CardSize) => void] {
  const [size, set] = useState<CardSize>(readCardSize);
  return [
    size,
    (next) => {
      localStorage.setItem(SIZE_KEY, next);
      set(next);
    },
  ];
}

// 照片解碼一次就留著，換版型、尺寸時不重抓
export function useBitmaps(): (path: string) => Promise<PhotoSource> {
  const bitmaps = useRef(new Map<string, Promise<PhotoSource>>());
  return (path) => {
    let hit = bitmaps.current.get(path);
    if (!hit) {
      hit = signPhotoUrls([path]).then((urls) => loadBitmap(urls[path] ?? ''));
      bitmaps.current.set(path, hit);
      hit.catch(() => bitmaps.current.delete(path));
    }
    return hit;
  };
}

/** 目前是第幾種排法（02 L〈換排法〉）。版型、尺寸（key）或張數改變時回到第一種；
 * count 是 undefined 表示圖還沒做好、不知道幾張，不算改變 */
export function useArrangement(key: string, count: number | undefined): [number, (total: number) => void] {
  const [state, set] = useState({ key, count, n: 0 });
  const changed = state.key !== key || (count !== undefined && state.count !== undefined && state.count !== count);
  if (changed || (state.count === undefined && count !== undefined)) set({ key, count, n: changed ? 0 : state.n });
  return [changed ? 0 : state.n, (total) => set((s) => ({ ...s, n: total > 1 ? (s.n + 1) % total : 0 }))];
}

// 第一次選到有好幾種排法的版型時提示一次（記在手機）
const ARRANGE_HINT_KEY = 'card.collage.arrange';

export function arrangeHint(total: number): string | undefined {
  if (total <= 1 || localStorage.getItem(ARRANGE_HINT_KEY)) return undefined;
  localStorage.setItem(ARRANGE_HINT_KEY, '1');
  return t('card.collage.again');
}

export interface Rendered {
  // 目前可以看、可以分享的成品；還沒做好是 null
  blob: Blob | null;
  url: string | null;
  // 預覽上那張（可能是上一版）
  shown: Blob | null;
  busy: boolean;
  failed: boolean;
  retry: () => void;
}

// key 一變就重畫；key 是 null 表示沒東西可畫。舊的成品留在預覽上直到新的做好，但不能分享
export function useRendered(key: string | null, draw: () => Promise<Blob>): Rendered {
  const [done, setDone] = useState<{ key: string; blob: Blob; url: string } | null>(null);
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (key === null) return;
    let cancelled = false;
    setFailedKey(null);
    draw().then(
      (blob) => {
        if (!cancelled) setDone({ key, blob, url: URL.createObjectURL(blob) });
      },
      () => {
        if (!cancelled) setFailedKey(key);
      },
    );
    return () => {
      cancelled = true;
    };
    // draw 每次都是新的函式；要不要重畫只看 key
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, attempt]);

  const url = done?.url;
  useEffect(() => (url ? () => URL.revokeObjectURL(url) : undefined), [url]);

  const current = done !== null && done.key === key;
  const failed = key !== null && failedKey === key;
  return {
    blob: current ? done.blob : null,
    url: key === null ? null : (done?.url ?? null),
    shown: key === null ? null : (done?.blob ?? null),
    busy: key !== null && !current && !failed,
    failed,
    retry: () => setAttempt((n) => n + 1),
  };
}
