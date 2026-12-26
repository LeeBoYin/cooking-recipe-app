// 「拼一張」「做成圖卡」「個人圖卡」的程式（畫圖、字型清單）不放進啟動檔，用到才下載。
// 使用者進到「我的菜」「我和朋友」或自己的一筆紀錄時先在背景下載：點下去時多半已經在手機上，
// 沒趕上的由 App.tsx 的骨架撐著。動態 import 同一個檔案只會下載一次。
export const loadFootprintPage = () => import('./FootprintPage.tsx').then((m) => ({ default: m.FootprintPage }));
export const loadCookCardPage = () => import('./CookCardPage.tsx').then((m) => ({ default: m.CookCardPage }));
export const loadProfileCardPage = () => import('./ProfileCardPage.tsx').then((m) => ({ default: m.ProfileCardPage }));

let requested = false;

// 等畫面空下來再下載，不和照片搶頻寬；下載失敗就算了，真的打開時會再試
export function preloadCardPages(): void {
  if (requested) return;
  requested = true;
  const run = () => {
    void loadFootprintPage().catch(() => { requested = false; });
    void loadCookCardPage().catch(() => { requested = false; });
    void loadProfileCardPage().catch(() => { requested = false; });
  };
  if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(run, { timeout: 3000 });
  else window.setTimeout(run, 1500);
}
