// 安裝到主畫面（12 ②）。Android 的 Chrome 會觸發 beforeinstallprompt，要在 App 一開始就接住，
// 之後新手引導才能在適當的時候叫出系統的安裝提示。iPhone 的 Safari 沒有這個事件，只能用圖文教學。
type InstallChoice = { outcome: 'accepted' | 'dismissed'; platform: string };
type BeforeInstallPromptEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<InstallChoice> };

let deferred: BeforeInstallPromptEvent | null = null;

// 這支手機從主畫面打開過（Android 裝好的 App 和 Chrome 共用儲存空間，之後在瀏覽器裡就不再提醒安裝）
const INSTALLED_KEY = 'was-installed';

function rememberInstalled(): void {
  try {
    localStorage.setItem(INSTALLED_KEY, '1');
  } catch {
    /* 沒辦法記就算了 */
  }
}

export function wasInstalled(): boolean {
  try {
    return localStorage.getItem(INSTALLED_KEY) === '1';
  } catch {
    return false;
  }
}

export function captureInstallPrompt(): void {
  if (isStandalone()) rememberInstalled();
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e as BeforeInstallPromptEvent;
  });
  window.addEventListener('appinstalled', () => {
    rememberInstalled();
    deferred = null;
  });
}

// 已經從主畫面打開（standalone）
export function isStandalone(): boolean {
  const nav = navigator as Navigator & { standalone?: boolean };
  return window.matchMedia('(display-mode: standalone)').matches || nav.standalone === true;
}

export function isIos(): boolean {
  const ua = navigator.userAgent;
  return /iPhone|iPad|iPod/.test(ua) || (ua.includes('Macintosh') && navigator.maxTouchPoints > 1);
}

export function isAndroid(): boolean {
  return /Android/i.test(navigator.userAgent);
}

export type InstallMode = 'ios' | 'prompt' | 'manual' | null;

// ios：圖文教學。prompt：叫系統的安裝提示。manual：Android 沒有系統提示時的手動教學。
// null：這一步用不到（電腦、已經從主畫面打開）
export function installMode(): InstallMode {
  if (isStandalone()) return null;
  if (isIos()) return 'ios';
  if (deferred) return 'prompt';
  return isAndroid() ? 'manual' : null;
}

export async function promptInstall(): Promise<boolean> {
  if (!deferred) return false;
  const event = deferred;
  deferred = null;
  await event.prompt();
  const choice = await event.userChoice;
  return choice.outcome === 'accepted';
}
