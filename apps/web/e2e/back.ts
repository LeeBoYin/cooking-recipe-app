import { expect, type Page } from '@playwright/test';

// Android 的返回（ui/backLayers.ts）。Playwright 按不到系統的返回鍵：記下 App 開的 CloseWatcher，
// 用瀏覽器的 requestClose() 關掉目前那一個，走的是和返回鍵同一條路。
declare class NativeWatcher extends EventTarget {
  requestClose(): void;
  destroy(): void;
}
type Win = { closeWatchers?: Set<{ requestClose: () => void }>; CloseWatcher: new () => NativeWatcher };

export const recordWatchers = (page: Page) =>
  page.addInitScript(() => {
    const w = window as unknown as Win;
    const alive = (w.closeWatchers = new Set());
    w.CloseWatcher = class extends w.CloseWatcher {
      constructor() {
        super();
        alive.add(this);
        this.addEventListener('close', () => alive.delete(this));
      }
      override destroy() {
        alive.delete(this);
        super.destroy();
      }
    };
  });

export const watching = (page: Page) => page.evaluate(() => (window as unknown as Win).closeWatchers?.size ?? 0);
/** 按一次返回；沒有人接（會離開 App）就失敗 */
export async function back(page: Page) {
  await expect.poll(() => watching(page)).toBe(1);
  await page.evaluate(() => [...((window as unknown as Win).closeWatchers ?? [])][0]?.requestClose());
}
