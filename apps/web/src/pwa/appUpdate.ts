// App 換新版的時機（04 ADR-09）：平常不問，離開一陣子再回來時自動換；等太久才由 UpdatePrompt 顯示提示，
// 設定頁也能自己按更新。這裡只管狀態與判斷，註冊 Service Worker 與畫面在 UpdatePrompt.tsx。
import { useSyncExternalStore } from 'react';
import { markUpdateRequested, safeStorage } from './bootDiagnostics.ts';
import { hasUnsavedEdits, isAutoReloadHeld } from './unsaved.ts';

// 離開這麼久再回來才自動換：選照片、開相機、Google 登入、分享都會短暫進背景，不能剛回來就重新載入
export const AWAY_MS = 5 * 60 * 1000;
// 新版等這麼久還沒換到，才顯示提示：資料庫的改動只保證和前一版 App 相容，舊版不能留太久
export const OVERDUE_MS = 24 * 60 * 60 * 1000;
// 回來後先等一下再換：點推播回來的訊息可能比「回到前景」晚一點到
export const SETTLE_MS = 600;
// 剛點推播打開某一頁：這次不換，讓他先看，也免得標成已讀的請求被重新載入打斷
export const PUSH_GRACE_MS = 5000;
// 新版 Service Worker 沒在這段時間內接手（有些 iOS 版本不發 controllerchange）也照樣重新載入
const RELOAD_FALLBACK_MS = 6000;
const ACTIVATE_WAIT_MS = 3000;
// 出錯畫面的「重新載入」最多等新版這麼久（檢查加下載），等不到就照樣重新載入
const LATEST_WAIT_MS = 10_000;
const SINCE_KEY = 'update_ready_since';

export interface AppUpdate {
  // 新版下載好了，還沒換
  ready: boolean;
  // 新版 Service Worker 已經接手（通常是另一個分頁按的），但這一頁有還沒存的內容，沒有重新載入
  takenOver: boolean;
  // 正在換（等新版接手、重新載入）
  applying: boolean;
  // 從什麼時候開始等
  since: number | null;
}

let state: AppUpdate = { ready: false, takenOver: false, applying: false, since: null };
const listeners = new Set<() => void>();
let activate: () => void = () => undefined;
let forced = false;
let fallback: number | undefined;
let reloading = false;
let lastPushAt = -Infinity;

function set(next: Partial<AppUpdate>): void {
  state = { ...state, ...next };
  listeners.forEach((l) => l());
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useAppUpdate(): AppUpdate {
  return useSyncExternalStore(subscribe, () => state);
}

// ── 判斷（純函式）──

export function shouldAutoUpdate(o: { ready: boolean; awayMs: number; online: boolean; editing: boolean; sincePushMs: number }): boolean {
  return o.ready && o.awayMs >= AWAY_MS && o.online && !o.editing && o.sincePushMs >= PUSH_GRACE_MS;
}

export function shouldPrompt(u: Pick<AppUpdate, 'ready' | 'takenOver' | 'since'>, now: number): boolean {
  if (u.takenOver) return true;
  return u.ready && u.since !== null && now - u.since >= OVERDUE_MS;
}

/** 記在手機上的開始時間：重新載入也要接著算。沒有、壞掉或在未來就從現在算 */
export function readSince(raw: string | null, now: number): number {
  const at = Number(raw);
  return Number.isFinite(at) && at > 0 && at <= now ? at : now;
}

// ── 狀態 ──

/** 新版下載好、在等著換 */
export function updateReady(activateNew: () => void, now = Date.now()): void {
  activate = activateNew;
  const store = safeStorage('local');
  let since = state.since ?? now;
  try {
    since = readSince(store?.getItem(SINCE_KEY) ?? null, since);
    store?.setItem(SINCE_KEY, String(since));
  } catch {
    /* 記不了就只算這次打開 */
  }
  set({ ready: true, since });
}

/** 沒有在等的新版：上次記的時間不要了 */
export function clearUpdateSince(): void {
  try {
    safeStorage('local')?.removeItem(SINCE_KEY);
  } catch {
    /* 清不掉就算了 */
  }
}

export function notePushOpened(now = Date.now()): void {
  lastPushAt = now;
}

export function canAutoUpdate(awayMs: number, now = Date.now()): boolean {
  return shouldAutoUpdate({
    ready: state.ready && !state.applying,
    awayMs,
    online: navigator.onLine,
    editing: hasUnsavedEdits() || isAutoReloadHeld(),
    sincePushMs: now - lastPushAt,
  });
}

/** 換成新版。force＝使用者自己按的（沒儲存的內容已經提醒過），一定會重新載入 */
export function applyUpdate({ force = false } = {}): void {
  forced ||= force;
  // 先記下「剛更新」：之後打開卡住時，錯誤回報才分得出是不是更新流程造成的
  markUpdateRequested();
  set({ applying: true });
  if (state.takenOver) {
    reloadIntoNew();
    return;
  }
  activate();
  fallback = window.setTimeout(reloadIntoNew, RELOAD_FALLBACK_MS);
}

/** 新版接手了：重新載入。等待的這一下可能又開始寫東西，另一個分頁更新時這一頁也可能正在寫，所以再看一次 */
export function reloadIntoNew(): void {
  window.clearTimeout(fallback);
  if (!forced && (hasUnsavedEdits() || isAutoReloadHeld())) {
    set({ takenOver: true, applying: false });
    return;
  }
  void reloadWhenActivated();
}

// 等新版 Service Worker 完全 activated（它會在這時清掉舊的預先快取、接手快取）才重新載入，
// 免得重新載入的第一批請求落在「舊快取已清、新快取還沒就緒」的空檔。只重新載入一次。
async function reloadWhenActivated(): Promise<void> {
  if (reloading) return;
  reloading = true;
  try {
    const sw = (await navigator.serviceWorker.getRegistration())?.active;
    if (sw && sw.state !== 'activated') {
      await new Promise<void>((resolve) => {
        const timer = window.setTimeout(resolve, ACTIVATE_WAIT_MS);
        sw.addEventListener('statechange', () => {
          if (sw.state === 'activated') {
            window.clearTimeout(timer);
            resolve();
          }
        });
      });
    }
  } catch {
    /* 照樣重新載入 */
  }
  window.location.reload();
}

/**
 * 出錯畫面的「重新載入」：這時 UpdatePrompt 不在畫面上，只重新載入會一直打開同一個舊版。
 * 先找有沒有新版（已經下載好的、正在下載的、剛部署的），有就讓它接手再重新載入。
 */
export async function reloadWithLatest(): Promise<void> {
  markUpdateRequested();
  let timer: number | undefined;
  await Promise.race([
    activateLatest().catch(() => undefined),
    new Promise<void>((resolve) => {
      timer = window.setTimeout(resolve, LATEST_WAIT_MS);
    }),
  ]);
  window.clearTimeout(timer);
  window.location.reload();
}

async function activateLatest(): Promise<void> {
  const registration = await navigator.serviceWorker?.getRegistration();
  if (!registration) return;
  if (!registration.waiting && !registration.installing) await registration.update();
  if (registration.installing) await reaches(registration.installing, ['installed', 'activated']);
  const next = registration.waiting;
  if (!next) return;
  const activated = reaches(next, ['activated']);
  // vite-plugin-pwa 產生的 Service Worker 收到這個訊息就接手
  next.postMessage({ type: 'SKIP_WAITING' });
  await activated;
}

// 等 Service Worker 走到指定的狀態；安裝失敗（redundant）也算等完
function reaches(sw: ServiceWorker, states: ServiceWorkerState[]): Promise<void> {
  const done = () => sw.state === 'redundant' || states.includes(sw.state);
  if (done()) return Promise.resolve();
  return new Promise((resolve) => {
    sw.addEventListener('statechange', () => {
      if (done()) resolve();
    });
  });
}
