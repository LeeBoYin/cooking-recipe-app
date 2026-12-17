// 效能頁的計算：數字怎麼寫、和上一版比有沒有變差（14 第四節）
import type { PerfMetric } from '@zhusha/core';
import type { AdminPerf, PerfCell } from '../../data/admin.ts';
import { formatNumber, t } from '../../i18n/index.ts';

/** 最上面的 5 格，也是依版本那張表的欄位 */
export const HEADLINE = ['app_ready', 'nav', 'lcp', 'inp', 'cls'] as const satisfies readonly PerfMetric[];
export const SCREENS = ['home', 'cook', 'mine', 'wishes', 'person', 'me', 'record'] as const;

/** 少於這個筆數變灰，也不拿來和上一版比 */
export const MIN_COUNT = 20;
/** 比上一版變差超過多少才標出來 */
export const WORSE_RATIO = 0.2;
// CLS 的數字很小，差一點點就會超過 20%：至少要多這麼多才算變差
const MIN_SHIFT_DIFF = 0.01;

const isShift = (metric: PerfMetric) => metric === 'cls' || metric === 'screen_cls';

/** 1 秒以上寫秒（一位小數），不到的寫毫秒；版面位移沒有單位，寫三位小數（門檻是 0.1，兩位看不出有沒有超過） */
export function perfText(metric: PerfMetric, value: number): string {
  if (isShift(metric)) return value.toFixed(3);
  // 先進位再看要寫哪一種，免得出現「1,000 毫秒」
  return Math.round(value) >= 1000 ? t('admin.perf.seconds', { n: (value / 1000).toFixed(1) }) : t('admin.perf.ms', { n: formatNumber(Math.round(value)) });
}

/** 變差的百分比；沒有變差太多、或筆數不夠比是 null */
export function worsePercent(metric: PerfMetric, now: PerfCell | undefined, prev: PerfCell | undefined): number | null {
  if (!now || !prev || now.count < MIN_COUNT || prev.count < MIN_COUNT) return null;
  const diff = now.p75 - prev.p75;
  if (isShift(metric) && diff < MIN_SHIFT_DIFF) return null;
  return diff > prev.p75 * WORSE_RATIO ? Math.round((diff / (prev.p75 || 1)) * 100) : null;
}

/** 依版本的每一列（新的在前），附上各指標和上一版比變差了多少 */
export function versionRows(versions: AdminPerf['versions']) {
  return versions.map((v, i) => ({
    ...v,
    cells: HEADLINE.map((metric) => ({
      metric,
      cell: v.metrics[metric],
      worse: worsePercent(metric, v.metrics[metric], versions[i + 1]?.metrics[metric]),
    })),
  }));
}
