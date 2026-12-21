import { useEffect, useId } from 'react';

// 有改了還沒儲存的內容：編輯畫面用 useUnsavedEdits 登記，離開畫面時自動清掉。
// 換新版重新載入前、點推播換頁前、載入失敗自動重新載入前看這裡（自動存的草稿不算）。
// 同時可能有好幾個畫面登記（例如紀錄頁的留言和上面的面板），所以各記各的。
const edits = new Map<string, { survivesSamePage: boolean }>();

export function setUnsavedEdits(key: string, value: boolean, survivesSamePage = false): void {
  if (value) edits.set(key, { survivesSamePage });
  else edits.delete(key);
}

/** samePage：要去的就是目前這一頁。面板與編輯畫面會關掉、內容不見；直接寫在頁面上的（留言）會留著，不算 */
export function hasUnsavedEdits({ samePage = false } = {}): boolean {
  if (!samePage) return edits.size > 0;
  return [...edits.values()].some((e) => !e.survivesSamePage);
}

/** survivesSamePage：同一頁重新打開時內容還在（直接寫在頁面上，不在面板或編輯畫面裡） */
export function useUnsavedEdits(dirty: boolean, { survivesSamePage = false } = {}): void {
  const key = useId();
  useEffect(() => {
    setUnsavedEdits(key, dirty, survivesSamePage);
    return () => setUnsavedEdits(key, false);
  }, [key, dirty, survivesSamePage]);
}

// 正在寫、會自動存的畫面（寫紀錄）：不算「還沒儲存」，但換新版不能在這時自動重新載入，存到一半會漏掉最後幾個字。
const holds = new Set<string>();

export function setAutoReloadHold(key: string, value: boolean): void {
  if (value) holds.add(key);
  else holds.delete(key);
}

export function isAutoReloadHeld(): boolean {
  return holds.size > 0;
}

export function useHoldAutoReload(): void {
  const key = useId();
  useEffect(() => {
    setAutoReloadHold(key, true);
    return () => setAutoReloadHold(key, false);
  }, [key]);
}
