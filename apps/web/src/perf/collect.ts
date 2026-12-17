// 效能量測的主體（14 第三節 3）：web-vitals、換頁與各畫面的互動、位移。
// 登入後畫面空下來才下載（data/track.ts）：瀏覽器把下載前的紀錄留在緩衝區（buffered），補得回來。
import { newId, PERF_NETWORKS, type PerfMetric, type PerfSample, type TrackScreen } from '@zhusha/core';
import { onCLS, onFCP, onINP, onLCP, onTTFB, type MetricWithAttribution } from 'web-vitals/attribution';
import { screenOf } from '../features/shell/ScreenTracker.tsx';
import { connectMarks } from './marks.ts';
import { createPerfSession } from './session.ts';

type EventEntry = PerformanceEntry & { interactionId?: number };
type ShiftEntry = PerformanceEntry & { value: number; hadRecentInput: boolean };

function network(): PerfSample['network'] {
  const type = (navigator as { connection?: { effectiveType?: string } }).connection?.effectiveType;
  return PERF_NETWORKS.find((n) => n === type);
}

// 收集一種效能紀錄；瀏覽器不支援時是 null
function collect<T extends PerformanceEntry>(type: string, options: object = {}): { take(): T[]; forget(before: number): void } | null {
  if (!PerformanceObserver.supportedEntryTypes?.includes(type)) return null;
  let entries: T[] = [];
  const add = (list: PerformanceEntry[]) => entries.push(...(list as T[]));
  const observer = new PerformanceObserver((list) => add(list.getEntries()));
  observer.observe({ type, buffered: true, ...options });
  return {
    take() {
      add(observer.takeRecords());
      return entries;
    },
    forget(before) {
      entries = entries.filter((e) => e.startTime > before);
    },
  };
}

let started = false;

export function startPerf(send: (sample: PerfSample) => void): void {
  if (started) return;
  started = true;

  const entry = performance.getEntriesByType('navigation')[0];
  const url = new URL(entry?.name ?? window.location.href);
  // 從後台打開的這一次都不量
  if (url.pathname.startsWith('/admin')) return;

  const emit = (sample: PerfSample) => {
    const net = network();
    send(net ? { ...sample, network: net } : sample);
  };

  const events = collect<EventEntry>('event', { durationThreshold: 16 });
  const shifts = collect<ShiftEntry>('layout-shift');
  const between = (from: number, to: number) => (e: PerformanceEntry) => e.startTime > from && e.startTime <= to;
  const session = createPerfSession({
    opened: { screen: screenOf(url.pathname), feed: url.pathname === '/' && !url.search && !url.hash },
    newId,
    emit,
    slowest(from, to) {
      const durations = (events?.take() ?? []).filter((e) => e.interactionId).filter(between(from, to)).map((e) => e.duration);
      return durations.length > 0 ? Math.max(...durations) : null;
    },
    shifted(from, to) {
      if (!shifts) return null;
      // 剛操作完的位移是預期中的，不算（和 CLS 的算法一樣）
      return shifts.take().filter((e) => !e.hadRecentInput).filter(between(from, to)).reduce((sum, e) => sum + e.value, 0);
    },
  });

  const drain = () => {
    const keep = session.drain();
    events?.forget(keep);
    shifts?.forget(keep);
  };

  // 下載前有沒有進過背景：載入的指標會包含在背景停住的時間，就不量
  let hidden = false;
  // 緩衝區裡的紀錄要等下一個工作才會送到，晚一點再補算之前的記號
  setTimeout(() => {
    connectMarks((m) => {
      try {
        session.handle(m);
        if (m.type === 'hide') {
          hidden = true;
          drain();
        } else if (m.type === 'ready') setTimeout(drain, 500); // 按下的那一次互動要等畫面更新完才有紀錄
      } catch {
        // 少一筆量測而已
      }
    });
    window.addEventListener('pageshow', (e) => {
      if (e.persisted) session.restored();
    });
    vitals();
  }, 100);

  function vitals() {
    // 同一個指標會在每次進背景時更新：用同一個 ID 送，後端留最後的值
    const ids = new Map<string, string>();
    const report = (metric: PerfMetric, screen: (m: MetricWithAttribution) => TrackScreen) => (m: MetricWithAttribution) => {
      const id = ids.get(m.id) ?? newId();
      ids.set(m.id, id);
      emit({ id, metric, value: m.value, screen: screen(m), source: m.navigationType === 'back-forward-cache' ? 'bfcache' : 'cold' });
    };
    const opened = () => session.screenAt(0);
    if (!hidden) {
      onTTFB(report('ttfb', opened));
      onFCP(report('fcp', opened));
      onLCP(report('lcp', opened));
    }
    // 發生的那一刻在哪個畫面，記在那個畫面上
    onINP(report('inp', (m) => (m.name === 'INP' ? session.screenAt(m.attribution.interactionTime ?? 0) : opened())));
    onCLS(report('cls', (m) => (m.name === 'CLS' ? session.screenAt(m.attribution.largestShiftTime ?? 0) : opened())));
  }
}
