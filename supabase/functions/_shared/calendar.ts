// 每天的日曆（05 CalendarDay）：解析中央氣象署「日曆資料」與行政院人事行政總處「政府行政機關辦公日曆表」的 CSV。
// 這裡只做解析與組合，不連網、不寫資料庫（抓檔案與寫入在 background-jobs/calendar.ts）。
// 原則是「整年覆寫」：任何一份檔案少了、格式變了，整個丟錯誤，不寫半套。

// 氣象署的資料放在公開的 S3：節氣的發生日期與時刻、國農曆日期對照
export const CWA_SOLAR_TERMS_URL = 'https://cwaopendata.s3.ap-northeast-1.amazonaws.com/Astronomy/A-A0087-003.csv';
export const CWA_LUNAR_URL = 'https://cwaopendata.s3.ap-northeast-1.amazonaws.com/Astronomy/A-A0087-001.csv';
// 辦公日曆一年一個檔案，下載網址在 data.gov.tw 的資料集 API 裡。它擋 Edge Function（403），
// 所以這一個請求由資料庫送（public.request_calendar_dataset，網址寫在那裡）

// 欄位名稱和 public.calendar_days 一樣，整包直接交給 save_calendar_days
export interface CalendarDay {
  date: string; // 'YYYY-MM-DD'
  solar_term: string | null;
  solar_term_at: string | null; // 'HH:mm'，台灣時間
  lunar_month: number;
  lunar_day: number;
  lunar_leap: boolean;
  day_off: boolean | null; // 人事行政總處還沒公布的年份是 null
  note: string | null;
}

export interface LunarDay {
  date: string;
  month: number;
  day: number;
  leap: boolean;
}
export interface SolarTerm {
  date: string;
  term: string;
  time: string;
}
export interface OfficeDay {
  date: string;
  off: boolean;
  note: string | null;
}

export type CalendarErrorCode = 'fetch_failed' | 'bad_format' | 'dgpa_dataset_changed' | 'incomplete_year';

export class CalendarError extends Error {
  constructor(readonly code: CalendarErrorCode, detail: string) {
    super(`${code}:${detail}`);
  }
}

// 第一列是欄位名稱，要和預期的一樣（來源改版時停下來，不要照舊欄位硬讀）
function csvRows(text: string, header: string[], source: string): string[][] {
  const lines = text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .filter((l) => l.trim());
  const cells = (line: string) => line.split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
  const first = cells(lines[0] ?? '');
  if (header.some((name, i) => first[i] !== name)) throw new CalendarError('bad_format', `${source}_header`);
  // 整列都是空的跳過（氣象署的農曆檔最後一列是「,,,,,」）
  return lines
    .slice(1)
    .map(cells)
    .filter((row) => row.some((c) => c !== ''));
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function parseSolarTerms(text: string): SolarTerm[] {
  const out: SolarTerm[] = [];
  for (const [date, term, time] of csvRows(text, ['日期', '節氣', '節氣時分'], 'solar_terms')) {
    if (term === '-' || term === '') continue;
    const t = /^(\d{1,2}):(\d{2})$/.exec(time ?? '');
    if (!DATE.test(date) || !t) throw new CalendarError('bad_format', 'solar_terms_row');
    out.push({ date, term, time: `${t[1].padStart(2, '0')}:${t[2]}` });
  }
  return out;
}

export function parseLunar(text: string): LunarDay[] {
  return csvRows(text, ['日期', '民國年', '農曆年', '農曆月', '農曆日'], 'lunar').map(([date, , , month, day]) => {
    const m = /^(閏?)(\d{1,2})$/.exec(month ?? '');
    const d = Number(day);
    if (!DATE.test(date) || !m || !Number.isInteger(d) || d < 1 || d > 30) throw new CalendarError('bad_format', 'lunar_row');
    return { date, month: Number(m[2]), day: d, leap: m[1] === '閏' };
  });
}

// 「是否放假」：2 是放假、0 是上班
export function parseOfficeCalendar(text: string): OfficeDay[] {
  return csvRows(text, ['西元日期', '星期', '是否放假', '備註'], 'office').map(([d, , off, ...note]) => {
    if (!/^\d{8}$/.test(d) || (off !== '0' && off !== '2')) throw new CalendarError('bad_format', 'office_row');
    return { date: `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}`, off: off === '2', note: note.join(',').trim() || null };
  });
}

// 資料集 API 回的 JSON 裡所有的下載網址；讀不出來回空陣列
function downloadUrls(json: string): string[] {
  try {
    const list: unknown = JSON.parse(json)?.result?.distribution;
    if (!Array.isArray(list)) return [];
    return list
      .map((item) => String(item?.resourceDownloadUrl ?? ''))
      .filter((u) => u.startsWith('https://www.dgpa.gov.tw/FileConversion?'));
  } catch {
    return [];
  }
}

// 某一年辦公日曆的下載網址；還沒公布回 null。
// 同一年有好幾版時取最後上傳的（filename 裡帶上傳的年月）；「Google 行事曆專用」的格式不同，不用。
export function officeCalendarUrl(json: string, year: number): string | null {
  const urls = downloadUrls(json);
  // 一個網址都找不到是來源改版了，不能當成「還沒公布」
  if (urls.length === 0) throw new CalendarError('dgpa_dataset_changed', 'no_links');
  const param = (u: string, key: string) => new URL(u).searchParams.get(key) ?? '';
  const rocYear = String(year - 1911);
  const candidates = [...new Set(urls)].filter((u) => param(u, 'name').startsWith(rocYear) && !param(u, 'name').includes('Google'));
  candidates.sort((a, b) => param(a, 'filename').localeCompare(param(b, 'filename')));
  return candidates.at(-1) ?? null;
}

const daysInYear = (year: number) => (Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1)) / 86_400_000;

// 氣象署有發布節氣的年份，就是要整理的年份
export function yearsWithSolarTerms(terms: SolarTerm[]): number[] {
  return [...new Set(terms.map((t) => Number(t.date.slice(0, 4))))].sort((a, b) => a - b);
}

// offices 沒有的年份＝辦公日曆還沒公布，放假與備註留空
export function buildCalendarDays(lunar: LunarDay[], terms: SolarTerm[], offices: Map<number, OfficeDay[]>): CalendarDay[] {
  const years = yearsWithSolarTerms(terms);
  if (years.length === 0) throw new CalendarError('incomplete_year', 'no_year');
  const termByDate = new Map(terms.map((t) => [t.date, t]));
  const out: CalendarDay[] = [];
  for (const year of years) {
    const prefix = `${year}-`;
    const days = lunar.filter((d) => d.date.startsWith(prefix));
    if (new Set(days.map((d) => d.date)).size !== daysInYear(year) || days.length !== daysInYear(year)) {
      throw new CalendarError('incomplete_year', `lunar_${year}`);
    }
    if (new Set(terms.filter((t) => t.date.startsWith(prefix)).map((t) => t.term)).size !== 24) {
      throw new CalendarError('incomplete_year', `solar_terms_${year}`);
    }
    const office = offices.get(year);
    const officeByDate = new Map((office ?? []).map((d) => [d.date, d]));
    if (office && days.some((d) => !officeByDate.has(d.date))) throw new CalendarError('incomplete_year', `office_${year}`);
    for (const d of days) {
      const term = termByDate.get(d.date);
      const o = officeByDate.get(d.date);
      out.push({
        date: d.date,
        solar_term: term?.term ?? null,
        solar_term_at: term?.time ?? null,
        lunar_month: d.month,
        lunar_day: d.day,
        lunar_leap: d.leap,
        day_off: o?.off ?? null,
        note: o?.note ?? null,
      });
    }
  }
  return out;
}
