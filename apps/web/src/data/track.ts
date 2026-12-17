// 產品事件（14 第三節）：`track(名稱, 屬性)` 把事件放進佇列，每 10 秒送一次；
// 離開畫面（visibilitychange 變 hidden）時再送一次，用 fetch 加 keepalive（sendBeacon 不能帶 Authorization）。
// 屬性的型別由 packages/core 的白名單推導，送錯事件或值型別檢查就擋下。只記操作，不記內容。
// 沒登入不送；送不出去就丟掉。
// 載入與操作速度（src/perf/）搭同一批送。
import { newId, type PerfSample, type TrackBatch, type TrackScreen, type TrackWireEvent } from '@zhusha/core';
import { markNow } from '../perf/marks.ts';
import { importQuietly } from '../pwa/bootDiagnostics.ts';
import { platformFromUserAgent } from './errors.ts';
import { supabase } from './supabase.ts';
import { createTracker, type TrackArgs } from './trackQueue.ts';

const FLUSH_EVERY_MS = 10_000;

function isStandalone(): boolean {
  return (navigator as { standalone?: boolean }).standalone === true || window.matchMedia('(display-mode: standalone)').matches;
}

async function send(events: TrackWireEvent[], vitals: PerfSample[]): Promise<void> {
  const { data } = await supabase().auth.getSession();
  const token = data.session?.access_token;
  if (!token) return; // 沒登入：丟掉
  const batch: TrackBatch = {
    appVersion: __APP_VERSION__,
    platform: platformFromUserAgent(navigator.userAgent),
    installed: isStandalone(),
    events,
    buildId: __BUILD_ID__,
    vitals,
  };
  await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/track`, {
    method: 'POST',
    keepalive: true,
    headers: {
      authorization: `Bearer ${token}`,
      apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? '',
      'content-type': 'application/json',
    },
    body: JSON.stringify(batch),
  });
}

const tracker = createTracker({ now: () => Date.now(), newId, send });

export const track = tracker.track;
export const trackScreen = (screen: TrackScreen): void => tracker.setScreen(screen);
export type { TrackArgs };

let started = false;

// 量測的程式（web-vitals 與計算）等畫面空下來才下載，不算進啟動檔；下載失敗就不量
function loadPerf(): void {
  const load = () => void importQuietly(() => import('../perf/collect.ts')).then((m) => m?.startPerf(tracker.vital));
  if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(load, { timeout: 5000 });
  else window.setTimeout(load, 2000);
}

// 登入後的畫面開始時呼叫一次；回傳停止用的函式
export function startTracking(): () => void {
  if (started) return () => undefined;
  started = true;
  tracker.foreground();
  loadPerf();
  const timer = window.setInterval(() => void tracker.flush(), FLUSH_EVERY_MS);
  const onVisibility = () => {
    if (document.visibilityState === 'hidden') {
      markNow('hide');
      void tracker.flush();
    } else {
      markNow('show');
      tracker.foreground();
    }
  };
  document.addEventListener('visibilitychange', onVisibility);
  // 登出：佇列裡的事件丟掉，下一位登入的人不會收到
  const { data } = supabase().auth.onAuthStateChange((event) => {
    if (event === 'SIGNED_OUT') tracker.clear();
  });
  return () => {
    started = false;
    window.clearInterval(timer);
    document.removeEventListener('visibilitychange', onVisibility);
    data.subscription.unsubscribe();
  };
}
