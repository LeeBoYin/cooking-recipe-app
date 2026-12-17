// 推播（02 K）：這支手機的訂閱狀態、開啟、關閉。
// 系統的權限視窗只能由使用者點按鈕觸發，所以 enablePush 一定要從點擊的處理函式裡叫。
// 訂閱存在雲端（push_subscriptions，由 subscribe_push 寫入）；手機端只讀得到「這支手機有沒有訂閱」。
import { supabase } from '../data/supabase.ts';
import { track } from '../data/track.ts';
import { isIos, isStandalone } from './install.ts';

// unsupported：這個瀏覽器不能推播、或這個環境沒設 VAPID 公開金鑰
// needs_install：iPhone 還沒加到主畫面
// blocked：系統把通知擋住了（要到手機設定打開）
export type PushState = 'unsupported' | 'needs_install' | 'blocked' | 'off' | 'on';

// 使用者自己在這支手機關掉推播的記號。系統權限不會跟著收回，沒有這個記號，下次打開 App 就會被 syncPush 補訂回來。
// 跟訂閱一樣算在手機上，不分帳號：登出、換帳號不清，按了打開才清
const TURNED_OFF_KEY = 'push-turned-off';

function turnedOff(): boolean {
  try {
    return localStorage.getItem(TURNED_OFF_KEY) === '1';
  } catch {
    return false;
  }
}

function setTurnedOff(off: boolean): void {
  try {
    if (off) localStorage.setItem(TURNED_OFF_KEY, '1');
    else localStorage.removeItem(TURNED_OFF_KEY);
  } catch {
    /* 沒辦法記就算了 */
  }
}

function vapidKey(): string | null {
  return import.meta.env.VITE_VAPID_PUBLIC_KEY?.trim() || null;
}

function supported(): boolean {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

function platform(): 'ios' | 'android' | 'desktop' {
  if (isIos()) return 'ios';
  return /Android/i.test(navigator.userAgent) ? 'android' : 'desktop';
}

function toKey(b64url: string): Uint8Array<ArrayBuffer> {
  const p = b64url.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(p + '='.repeat((4 - (p.length % 4)) % 4));
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function currentSubscription(): Promise<PushSubscription | null> {
  const reg = await navigator.serviceWorker.getRegistration();
  return (await reg?.pushManager.getSubscription()) ?? null;
}

export async function getPushState(): Promise<PushState> {
  if (!vapidKey()) return 'unsupported';
  if (isIos() && !isStandalone()) return 'needs_install';
  if (!supported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'blocked';
  if (Notification.permission === 'granted') return (await currentSubscription()) ? 'on' : 'off';
  return 'off';
}

async function saveSubscription(sub: PushSubscription): Promise<void> {
  const json = sub.toJSON();
  const p256dh = json.keys?.p256dh;
  const auth = json.keys?.auth;
  if (!json.endpoint || !p256dh || !auth) throw new Error('bad_subscription');
  const { error } = await supabase().rpc('subscribe_push', {
    p_endpoint: json.endpoint,
    p_p256dh: p256dh,
    p_auth_secret: auth,
    p_platform: platform(),
  });
  if (error) throw error;
}

// 打開：先叫系統的權限視窗，允許了才訂閱。回傳之後的狀態
export async function enablePush(): Promise<PushState> {
  const key = vapidKey();
  if (!key || !supported()) return getPushState();
  let permission = Notification.permission;
  if (permission === 'default') {
    permission = await Notification.requestPermission();
    track('push.permission', { result: permission === 'granted' ? 'granted' : permission === 'denied' ? 'denied' : 'dismissed' });
  }
  if (permission !== 'granted') return permission === 'denied' ? 'blocked' : 'off';
  setTurnedOff(false);
  const reg = await navigator.serviceWorker.ready;
  const sub =
    (await reg.pushManager.getSubscription()) ??
    (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toKey(key) }));
  await saveSubscription(sub);
  return 'on';
}

export async function disablePush(): Promise<PushState> {
  // 先記：後面就算失敗（例如沒網路），也不該再自己打開
  setTurnedOff(true);
  const sub = await currentSubscription();
  if (sub) {
    const { endpoint } = sub;
    await sub.unsubscribe();
    const { error } = await supabase().rpc('unsubscribe_push', { p_endpoint: endpoint });
    if (error) throw error;
  }
  return getPushState();
}

// 已經允許通知時，把訂閱再寫一次（瀏覽器可能換了訂閱、或雲端因為失效刪掉了）；
// 允許了卻沒有訂閱（例如 Service Worker 被註銷過）就補訂一次，使用者自己關掉的除外。失敗就算了，下次再試
export async function syncPush(): Promise<void> {
  try {
    const key = vapidKey();
    if (!key || !supported() || (isIos() && !isStandalone())) return;
    if (Notification.permission !== 'granted') return;
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      if (turnedOff()) return;
      sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toKey(key) });
    }
    await saveSubscription(sub);
  } catch {
    /* 下次再試 */
  }
}
