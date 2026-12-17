// 效能的記號（14 第三節 3）：換頁從哪一刻按下、新畫面的真資料哪一刻畫出來、進出背景。
// 這個檔在啟動檔裡，只記時間，越小越好；計算與 web-vitals 在 collect.ts，畫面空下來才下載，
// 之前的記號先留著，下載好再照順序補算。任何一步失敗都只是少一筆量測，不影響操作。
import type { TrackScreen } from '@zhusha/core';
import { useLayoutEffect } from 'react';
import { useLocation } from 'react-router';

// 時間都是 performance.now() 的毫秒
export type PerfMark =
  // 換頁；auto 是程式自己轉址（不是使用者按的），接在進行中的那一次換頁後面
  | { type: 'go'; at: number; from: TrackScreen; to: TrackScreen; auto: boolean }
  // 真資料放進畫面（at）、畫出來（painted）；dataAt 是資料到手機的時間
  | { type: 'ready'; at: number; painted: number; dataAt: number; screen: TrackScreen }
  // 進背景、回到前景；void：開 App 之後停在登入或新手引導，這次的「開 App 到動態可用」不算
  | { type: 'hide' | 'show' | 'void'; at: number };

let sink: ((m: PerfMark) => void) | undefined;
let early: PerfMark[] = [];

export function mark(m: PerfMark): void {
  if (sink) sink(m);
  else if (early.length < 200) early.push(m);
}

export const markNow = (type: 'hide' | 'show' | 'void') => mark({ type, at: performance.now() });

/** 接上計算的程式：先補算之前的記號 */
export function connectMarks(fn: (m: PerfMark) => void): void {
  sink = fn;
  early.forEach(fn);
  early = [];
}

/** 正在處理的這個操作是哪一刻按下的；不是操作引起的就是現在 */
export const pressedAt = () => Math.min(window.event?.timeStamp ?? Infinity, performance.now());

/**
 * 主要畫面在「真資料已經放進畫面、不是骨架」時呼叫。
 * updatedAt：這個畫面等的每一份資料的 dataUpdatedAt；不用等資料的畫面不傳
 */
export function useScreenReady(screen: TrackScreen, ready: boolean, ...updatedAt: number[]): void {
  const { pathname } = useLocation();
  useLayoutEffect(() => {
    if (!ready) return;
    const at = performance.now();
    const dataAt = at - Date.now() + Math.max(0, ...updatedAt);
    // 第一次在這次更新畫出來之前、第二次在之後
    requestAnimationFrame(() => requestAnimationFrame(() => mark({ type: 'ready', at, painted: performance.now(), dataAt, screen })));
    // 只看第一次準備好的那一刻，之後的重讀不算
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [screen, ready, pathname]);
}
