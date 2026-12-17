// 打開 App 卡住時的記錄與自動復原（02 K、04 ADR-09）。
// 寫入端在 index.html 的內嵌程式（主程式沒載入時只有它能跑），這裡負責：
// 下次成功打開時把記下的狀況用錯誤回報送出、按「重新整理」前記旗標、載入失敗時清快取重新載入一次。
// 只記操作與檔名（程式檔的路徑），不記任何使用者內容。
import { isModuleLoadError, reportError, toErrorKind } from '../data/errors.ts';
import { hasUnsavedEdits } from './unsaved.ts';

// 以下的 key 與格式要和 index.html 的內嵌程式一致
export const BOOT_REPORT_KEY = 'boot_report';
export const UPDATE_FLAG_KEY = 'update_requested_at';
export const RECOVER_GUARD_KEY = 'load_recover_at';

// 按了「重新整理」之後多久內的卡住，算「剛按了更新」
export const UPDATE_FLAG_TTL_MS = 10 * 60 * 1000;
// 自動重新載入一次之後，這段時間內不再自動重新載入（防無限循環）
export const RECOVER_COOLDOWN_MS = 5 * 60 * 1000;

export type BootReason = 'stalled' | 'recovered';

export interface BootReport {
  reason: BootReason;
  // 從開始載入到記錄的秒數
  elapsedSec: number;
  // 當下有沒有 Service Worker 在控制這一頁
  hasController: boolean;
  // 是不是剛按了更新提示的「重新整理」
  afterUpdate: boolean;
  // 載入失敗的程式檔路徑（不含網域與查詢字串）
  failed: string[];
}

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export function safeStorage(kind: 'local' | 'session'): Store | null {
  try {
    return kind === 'local' ? window.localStorage : window.sessionStorage;
  } catch {
    return null;
  }
}

// 網址只留路徑：/assets/index-abc.js。不是網址的字串原樣回傳（截短）
export function pathOnly(url: string): string {
  try {
    return new URL(url, 'https://x.invalid').pathname.slice(0, 60);
  } catch {
    return url.slice(0, 60);
  }
}

// 錯誤回報的種類與位置（位置上限 100 字；經過時間分段，讓資料庫端能合併同類）
export function describeBootReport(r: BootReport): { kind: string; location: string } {
  const kind = r.reason === 'recovered' ? 'boot_load_recovered' : 'boot_stalled';
  const bucket = r.elapsedSec < 10 ? 'lt10' : r.elapsedSec < 30 ? 'lt30' : 'ge30';
  const parts = [`t_${bucket}`, `sw_${r.hasController ? 1 : 0}`, `upd_${r.afterUpdate ? 1 : 0}`];
  const files = r.failed.map((f) => f.replace(/^\/assets\//, '')).slice(0, 2);
  const location = [...parts, ...(files.length ? [`f_${files.join(',')}`] : ['f_none'])].join(' ').slice(0, 100);
  return { kind: toErrorKind(kind), location };
}

export function parseBootReport(raw: string | null): BootReport | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<BootReport>;
    if (v.reason !== 'stalled' && v.reason !== 'recovered') return null;
    return {
      reason: v.reason,
      elapsedSec: typeof v.elapsedSec === 'number' && Number.isFinite(v.elapsedSec) ? Math.max(0, Math.round(v.elapsedSec)) : 0,
      hasController: v.hasController === true,
      afterUpdate: v.afterUpdate === true,
      failed: Array.isArray(v.failed) ? v.failed.filter((f): f is string => typeof f === 'string').map(pathOnly) : [],
    };
  } catch {
    return null;
  }
}

// 「剛按了更新」：旗標在 TTL 內
export function wasUpdateRequested(raw: string | null, now: number): boolean {
  const at = Number(raw);
  return Number.isFinite(at) && at > 0 && now - at >= 0 && now - at <= UPDATE_FLAG_TTL_MS;
}

// 這次啟動能不能自動重新載入：冷卻時間內已經做過就不再做；可以的話順手記下時間
export function claimRecovery(store: Store | null, now: number): boolean {
  if (!store) return false;
  try {
    const last = Number(store.getItem(RECOVER_GUARD_KEY));
    if (Number.isFinite(last) && last > 0 && now - last < RECOVER_COOLDOWN_MS) return false;
    store.setItem(RECOVER_GUARD_KEY, String(now));
    return true;
  } catch {
    return false;
  }
}

// 按下更新提示的「重新整理」前記一筆
export function markUpdateRequested(): void {
  try {
    safeStorage('local')?.setItem(UPDATE_FLAG_KEY, String(Date.now()));
  } catch {
    /* 記不了就算了 */
  }
}

// 只清快取、不註銷 Service Worker（註銷會讓推播訂閱消失）
export async function clearCaches(): Promise<void> {
  try {
    if (!('caches' in window)) return;
    const keys = await caches.keys();
    await Promise.all(keys.map((k) => caches.delete(k)));
  } catch {
    /* 清不掉也照樣重新載入 */
  }
}

function saveReport(r: BootReport): void {
  try {
    safeStorage('local')?.setItem(BOOT_REPORT_KEY, JSON.stringify(r));
  } catch {
    /* 記不了就算了 */
  }
}

// 程式檔載入失敗（含 vite:preloadError）：清快取、自動重新載入一次。回傳有沒有開始重新載入
export function recoverFromLoadFailure(failedUrl?: string): boolean {
  const now = Date.now();
  if (!claimRecovery(safeStorage('session'), now)) return false;
  saveReport({
    reason: 'recovered',
    elapsedSec: Math.round(performance.now() / 1000),
    hasController: Boolean(navigator.serviceWorker?.controller),
    afterUpdate: wasUpdateRequested(safeStorage('local')?.getItem(UPDATE_FLAG_KEY) ?? null, now),
    failed: failedUrl ? [pathOnly(failedUrl)] : [],
  });
  const go = () => window.location.reload();
  window.setTimeout(go, 1500);
  void clearCaches().then(go, go);
  return true;
}

// React 成功啟動後：把上次記下的狀況送出並清掉
export function flushBootReport(): void {
  const store = safeStorage('local');
  if (!store) return;
  let report: BootReport | null = null;
  try {
    report = parseBootReport(store.getItem(BOOT_REPORT_KEY));
    store.removeItem(BOOT_REPORT_KEY);
    // 更新旗標只管一次啟動：成功打開就清掉
    store.removeItem(UPDATE_FLAG_KEY);
  } catch {
    return;
  }
  if (!report) return;
  const { kind, location } = describeBootReport(report);
  void reportError(kind, location, 'critical');
}

let quiet = 0;

// 可有可無的程式檔（效能量測）：載入失敗就算了，不自動重新載入、不回報，回傳 undefined
export async function importQuietly<T>(load: () => Promise<T>): Promise<T | undefined> {
  quiet += 1;
  try {
    return await load();
  } catch {
    return undefined;
  } finally {
    quiet -= 1;
  }
}

// 懶載入的程式檔載入失敗（新版部署後舊頁面找不到舊檔名）時自動復原。
// 還有沒儲存的編輯時不自動重新載入（會不見），交給畫面自己的錯誤處理。
export function installLoadRecovery(): void {
  const recover = (url?: string) => {
    if (quiet > 0 || hasUnsavedEdits()) return;
    recoverFromLoadFailure(url);
  };
  window.addEventListener('vite:preloadError', () => recover());
  window.addEventListener('unhandledrejection', (e) => {
    if (isModuleLoadError(e.reason)) recover();
  });
}
