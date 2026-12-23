import { useLayoutEffect, useRef, useState } from 'react';
import { scrollToPhoto } from './photoDots.ts';
import { placeIndex, rememberPlace } from './photoPlace.ts';

// 照片輪播（動態的卡片與一筆紀錄頁共用）：掛上時停在上次看的那一張，滑動時記下來。
// 用 layout effect：畫面顯示之前、換頁轉場拍下新畫面之前就捲好，看不到從第一張跳過去。
export function usePhotoPlace<T extends HTMLElement>(key: string, paths: string[]) {
  const scroller = useRef<T>(null);
  const [index, setIndex] = useState(() => placeIndex(key, paths));
  const order = paths.join('\n');
  // 照片晚到、或編輯後換了順序時再對一次
  useLayoutEffect(() => {
    const at = placeIndex(key, paths);
    setIndex(at);
    scrollToPhoto(scroller.current, at);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, order]);
  const onScroll = () => {
    const el = scroller.current;
    if (!el || el.clientWidth === 0) return;
    const at = Math.min(paths.length - 1, Math.max(0, Math.round(el.scrollLeft / el.clientWidth)));
    rememberPlace(key, paths, at);
    setIndex(at);
  };
  return { scroller, index, onScroll };
}
