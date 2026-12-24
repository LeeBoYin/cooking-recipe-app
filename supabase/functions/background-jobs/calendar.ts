// seasonal_calendar（16 第六節〈時節卡〉）：抓氣象署的日曆資料與人事行政總處的辦公日曆，整年交給 save_calendar_days。
// 不呼叫 AI，不受預算與 AI 總開關影響。抓不到或格式不對就照一般任務退避重試。
import {
  buildCalendarDays,
  CalendarError,
  CWA_LUNAR_URL,
  CWA_SOLAR_TERMS_URL,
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
  // 抓一個網址的內容；HTTP 狀態不是 2xx 要丟 Error('http_<狀態碼>')
  fetchBytes(url: string): Promise<Uint8Array>;
  // 兩次讀資料集回應之間的等待；抓檔案的時間用完要丟 TimeoutError
  wait(): Promise<void>;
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

// 抓不到的原因只留分類：錯誤訊息裡有整串網址，不記
function fetchFailure(e: unknown): string {
  if (!(e instanceof Error)) return 'network';
  if (/^http_\d{3}$/.test(e.message)) return e.message;
  if (e.name === 'TimeoutError') return 'timeout';
  return /certificate|tls|handshake/i.test(e.message) ? 'tls' : 'network';
}

interface DatasetResponse {
  status: number | null;
  content: string | null;
  timed_out: boolean | null;
  error: string | null;
}

// 資料集清單請資料庫抓：先送出，再一直讀到回應回來
async function fetchDataset(deps: CalendarDeps): Promise<string> {
  const fail = (reason: string) => new CalendarError('fetch_failed', `${reason}:data.gov.tw`);
  const requested = await deps.rpc('request_calendar_dataset', {});
  if (requested.error) throw fail('rpc');
  for (;;) {
    try {
      await deps.wait();
    } catch (e) {
      throw fail(fetchFailure(e));
    }
    const read = await deps.rpc('calendar_dataset_response', { p_id: requested.data });
    if (read.error) throw fail('rpc');
    const res = read.data as DatasetResponse | null;
    if (!res) continue;
    if (res.status === null) throw fail(res.timed_out ? 'timeout' : fetchFailure(new Error(res.error ?? '')));
    if (res.status < 200 || res.status > 299) throw fail(`http_${res.status}`);
    return res.content ?? '';
  }
}

async function collect(deps: CalendarDeps) {
  const get = async (url: string) => {
    try {
      return decodeText(await deps.fetchBytes(url));
    } catch (e) {
      // 只留原因和哪一台主機。last_error 最多 40 字，原因放前面才不會被切掉
      throw new CalendarError('fetch_failed', `${fetchFailure(e)}:${new URL(url).hostname}`);
    }
  };
  const [lunarText, termsText, datasetJson] = await Promise.all([get(CWA_LUNAR_URL), get(CWA_SOLAR_TERMS_URL), fetchDataset(deps)]);
  const terms = parseSolarTerms(termsText);
  const offices = new Map<number, OfficeDay[]>();
  await Promise.all(
    yearsWithSolarTerms(terms).map(async (year) => {
      const url = officeCalendarUrl(datasetJson, year);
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
