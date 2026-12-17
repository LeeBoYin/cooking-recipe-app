// 載入與操作速度的量測（14 第三節 3）：指標、畫面、來源的白名單，前端與 `track` 函式共用。
// 和產品事件同一批送，但分開驗證、分開存：不帶 session、不帶任何 ID，也不記網址與內容。
// 評等的門檻在資料庫（private.perf_rating），這裡不重複。

import { TRACK_SCREENS, type TrackScreen } from './events.ts';

export const PERF_METRICS = [
  'app_ready', // 開 App 到動態可用
  'nav', // App 內換頁：按下到新畫面的真資料畫出來
  'lcp',
  'inp',
  'cls',
  'fcp',
  'ttfb',
  'screen_inp', // 待在一個畫面期間最慢的一次互動
  'screen_cls', // 待在一個畫面期間版面位移的總和
] as const;
export type PerfMetric = (typeof PERF_METRICS)[number];

// 冷啟動、App 內換頁、回到前景、瀏覽器的上一頁快取
export const PERF_SOURCES = ['cold', 'nav', 'foreground', 'bfcache'] as const;
export type PerfSource = (typeof PERF_SOURCES)[number];

export const PERF_NETWORKS = ['slow-2g', '2g', '3g', '4g'] as const;
export type PerfNetwork = (typeof PERF_NETWORKS)[number];

export interface PerfSample {
  // 一筆量測一個隨機 ID；之後有更準的值時用同一個 ID 再送，後端改成最後的值
  id: string;
  metric: PerfMetric;
  value: number; // 毫秒；cls、screen_cls 沒有單位
  screen: TrackScreen;
  source: PerfSource;
  network?: PerfNetwork;
  // 只有 app_ready 與 nav：等資料、畫畫面（毫秒），資料是不是已經在快取
  waitMs?: number;
  paintMs?: number;
  cached?: boolean;
}

export const PERF_MAX_BATCH = 50;
export const PERF_MAX_MS = 600_000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BUILD_ID = /^[0-9a-f]{7,40}$/;

const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === 'string' && (list as readonly string[]).includes(v);
const inRange = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= PERF_MAX_MS;

// 通過回傳整理好的一筆（只留白名單的欄位），不合格回傳 null
export function validatePerfSample(raw: unknown): PerfSample | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== 'string' || !UUID.test(r.id)) return null;
  if (!oneOf(PERF_METRICS, r.metric) || !oneOf(TRACK_SCREENS, r.screen) || !oneOf(PERF_SOURCES, r.source)) return null;
  if (!inRange(r.value)) return null;
  if (r.network !== undefined && !oneOf(PERF_NETWORKS, r.network)) return null;
  const shift = r.metric === 'cls' || r.metric === 'screen_cls';
  const out: PerfSample = {
    id: r.id.toLowerCase(),
    metric: r.metric,
    value: shift ? Math.round(r.value * 10_000) / 10_000 : Math.round(r.value),
    screen: r.screen,
    source: r.source,
  };
  if (r.network !== undefined) out.network = r.network;
  if (r.metric === 'app_ready' || r.metric === 'nav') {
    if (!inRange(r.waitMs) || !inRange(r.paintMs) || typeof r.cached !== 'boolean') return null;
    out.waitMs = Math.round(r.waitMs);
    out.paintMs = Math.round(r.paintMs);
    out.cached = r.cached;
  } else if (r.waitMs !== undefined || r.paintMs !== undefined || r.cached !== undefined) return null;
  return out;
}

// 一批裡的量測：不合格的只丟那幾筆；沒有、或整個不是陣列時是空的。不影響同一批的產品事件
export function validatePerfSamples(raw: unknown): PerfSample[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, PERF_MAX_BATCH).flatMap((r) => validatePerfSample(r) ?? []);
}

// 建置的 commit（前 7 碼）；本機建置沒有，格式不對也當作沒有
export function cleanBuildId(raw: unknown): string {
  return typeof raw === 'string' && BUILD_ID.test(raw) ? raw : '';
}
