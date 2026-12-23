// seasonal_calendar（16 第六節〈時節卡〉）：抓氣象署的日曆資料與人事行政總處的辦公日曆，整年交給 save_calendar_days。
// 不呼叫 AI，不受預算與 AI 總開關影響。抓不到或格式不對就照一般任務退避重試。
import {
  buildCalendarDays,
  CalendarError,
  CWA_LUNAR_URL,
  CWA_SOLAR_TERMS_URL,
  DGPA_DATASET_URL,
  officeCalendarUrl,
  type OfficeDay,
  parseLunar,
  parseOfficeCalendar,
  parseSolarTerms,
  yearsWithSolarTerms,
} from '../_shared/calendar.ts';
import type { Rpc } from '../_shared/ai/usage.ts';

export interface CalendarDeps {
  rpc: Rpc;
  // 抓一個網址的內容；HTTP 狀態不是 2xx 要丟錯誤
  fetchBytes(url: string): Promise<Uint8Array>;
}

export interface CalendarSummary {
  claimed: number;
  done: number;
  failed: number;
}

// 辦公日曆有的年份是 Big5
function decodeText(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('big5').decode(bytes);
  }
}

async function collect(deps: CalendarDeps) {
  const get = async (url: string) => {
    try {
      return decodeText(await deps.fetchBytes(url));
    } catch {
      // 只留是哪一台主機：網址很長，也不需要
      throw new CalendarError('fetch_failed', new URL(url).hostname);
    }
  };
  const [lunarText, termsText, datasetHtml] = await Promise.all([get(CWA_LUNAR_URL), get(CWA_SOLAR_TERMS_URL), get(DGPA_DATASET_URL)]);
  const terms = parseSolarTerms(termsText);
  const offices = new Map<number, OfficeDay[]>();
  await Promise.all(
    yearsWithSolarTerms(terms).map(async (year) => {
      const url = officeCalendarUrl(datasetHtml, year);
      if (url) offices.set(year, parseOfficeCalendar(await get(url)));
    })
  );
  return buildCalendarDays(parseLunar(lunarText), terms, offices);
}

export async function runCalendarJobs(deps: CalendarDeps): Promise<CalendarSummary> {
  const summary: CalendarSummary = { claimed: 0, done: 0, failed: 0 };
  const claimed = await deps.rpc('claim_background_jobs', { p_kind: 'seasonal_calendar', p_limit: 1 });
  if (claimed.error) {
    console.error('background-jobs: claim seasonal_calendar failed', claimed.error.code ?? 'unknown');
    return summary;
  }
  for (const job of claimed.data as { id: string }[]) {
    summary.claimed++;
    let code: string;
    try {
      const days = await collect(deps);
      const saved = await deps.rpc('save_calendar_days', { p_days: days, p_job: job.id });
      if (!saved.error) {
        summary.done++;
        continue;
      }
      code = `save_calendar_days:${saved.error.code ?? 'unknown'}`;
    } catch (e) {
      code = e instanceof CalendarError ? e.message : 'exception';
    }
    console.error('background-jobs: seasonal_calendar failed', code);
    const failed = await deps.rpc('fail_background_job', { p_id: job.id, p_code: code, p_retry: true });
    if (failed.error) console.error('background-jobs: fail_background_job failed');
    summary.failed++;
  }
  return summary;
}
