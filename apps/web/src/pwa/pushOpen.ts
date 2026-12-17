// 點推播打開對的那一頁（02 K〈點推播〉）：訊息與網址的格式、收訊息、要怎麼換頁的判斷。不碰畫面，好測；
// 畫面在 PushOpenHost.tsx，送訊息的一邊在 public/push-sw.js（格式要一致，pushSw.test.ts 有比對）。

/** 重新打開 App 時，通知 ID 放在網址的這個參數 */
export const PUSH_ID_PARAM = 'push';
export const PUSH_OPEN_MESSAGE = 'push-open';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface PushOpen {
  pathname: string;
  hash: string;
  /** App 內的完整路徑（含查詢字串與 hash） */
  path: string;
  /** 通知 ID；沒有或格式不對就不標已讀 */
  id: string | null;
}

const cleanId = (id: unknown): string | null => (typeof id === 'string' && UUID.test(id) ? id : null);

/** 不是點推播的訊息、或要去別的網站，回傳 null */
export function parsePushOpen(data: unknown, origin: string): PushOpen | null {
  if (typeof data !== 'object' || data === null) return null;
  const { type, url, id } = data as { type?: unknown; url?: unknown; id?: unknown };
  if (type !== PUSH_OPEN_MESSAGE || typeof url !== 'string' || !url.startsWith('/')) return null;
  let to: URL;
  try {
    to = new URL(url, origin);
  } catch {
    return null;
  }
  if (to.origin !== origin) return null;
  return { pathname: to.pathname, hash: to.hash, path: to.pathname + to.search + to.hash, id: cleanId(id) };
}

/**
 * 收 Service Worker 的訊息。一收到就先回覆，再交給畫面處理（可能要先問使用者）：
 * 超過 1 秒沒回覆，Service Worker 會直接換網址，還沒儲存的內容就不見了。
 */
export function listenPushOpen(
  target: Pick<EventTarget, 'addEventListener' | 'removeEventListener'> | undefined,
  origin: string,
  onOpen: (open: PushOpen) => void,
): () => void {
  if (!target) return () => undefined;
  const listener = (e: Event) => {
    const { data, ports } = e as MessageEvent;
    const open = parsePushOpen(data, origin);
    if (!open) return;
    ports[0]?.postMessage('ok');
    onOpen(open);
  };
  target.addEventListener('message', listener);
  return () => target.removeEventListener('message', listener);
}

/**
 * 怎麼換頁：ask＝有還沒儲存的內容，先問；refresh＝已經在那一頁，不多推一筆；push＝照常前往。
 * unsaved 由呼叫的人給：同一頁時，直接寫在頁面上的留言不算（unsaved.ts）
 */
export function pushOpenAction(open: PushOpen, currentPathname: string, unsaved: (o: { samePage: boolean }) => boolean): 'ask' | 'refresh' | 'push' {
  const samePage = open.pathname === currentPathname;
  if (unsaved({ samePage })) return 'ask';
  return samePage ? 'refresh' : 'push';
}

// ── 重新打開 App（原本沒開，或 App 沒回覆）──
let cold: { pathname: string; id: string | null } | null = null;

/**
 * 啟動時在路由建立之前呼叫：讀出網址上的通知 ID 並清掉。
 * 保留 history.state：從外面打開的內頁要靠它墊一筆動態（backStack.ts）
 */
export function capturePushOpen(location: Pick<Location, 'href'> = window.location, history: Pick<History, 'state' | 'replaceState'> = window.history): void {
  const url = new URL(location.href);
  const raw = url.searchParams.get(PUSH_ID_PARAM);
  if (raw === null) return;
  url.searchParams.delete(PUSH_ID_PARAM);
  history.replaceState(history.state, '', url.pathname + url.search + url.hash);
  cold = { pathname: url.pathname, id: cleanId(raw) };
}

/** 只給一次 */
export function takeColdPushOpen(): { pathname: string; id: string | null } | null {
  const taken = cold;
  cold = null;
  return taken;
}
