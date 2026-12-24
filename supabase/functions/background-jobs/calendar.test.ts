import { assertEquals } from 'jsr:@std/assert@1';
import { CWA_LUNAR_URL, CWA_SOLAR_TERMS_URL, type CalendarDay, DGPA_DATASET_URL } from '../_shared/calendar.ts';
import { runCalendarJobs } from './calendar.ts';

const TERM_NAMES = ['小寒', '大寒', '立春', '雨水', '驚蟄', '春分', '清明', '穀雨', '立夏', '小滿', '芒種', '夏至', '小暑', '大暑', '立秋', '處暑', '白露', '秋分', '寒露', '霜降', '立冬', '小雪', '大雪', '冬至'];
const DATES = Array.from({ length: 365 }, (_, i) => new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10));
const OFFICE_URL = 'https://www.dgpa.gov.tw/FileConversion?filename=dgpa/files/202506/a.csv&nfix=&name=115.csv';

const FILES: Record<string, string> = {
  [CWA_LUNAR_URL]: ['日期,民國年,農曆年,農曆月,農曆日,星期', ...DATES.map((d) => `${d},115,丙午,1,1,1`)].join('\r\n'),
  [CWA_SOLAR_TERMS_URL]: ['日期,節氣,節氣時分', ...TERM_NAMES.map((t, i) => `${DATES[i * 15]},${t},08:00`)].join('\r\n'),
  [DGPA_DATASET_URL]: JSON.stringify({ result: { distribution: [{ resourceDownloadUrl: OFFICE_URL }] } }),
  [OFFICE_URL]: ['西元日期,星期,是否放假,備註', ...DATES.map((d) => `${d.replaceAll('-', '')},一,0,`)].join('\n'),
};

function setup(over: { jobs?: number; files?: Record<string, string | null>; saveError?: string; errors?: Record<string, Error> } = {}) {
  const calls: { fn: string; args: Record<string, unknown> }[] = [];
  const fetched: string[] = [];
  const files = { ...FILES, ...over.files };
  const run = () =>
    runCalendarJobs({
      rpc: (fn, args) => {
        calls.push({ fn, args });
        const jobs = Array.from({ length: over.jobs ?? 1 }, (_, i) => ({ id: `j${i + 1}` }));
        const error = fn === 'save_calendar_days' && over.saveError ? { code: over.saveError } : null;
        return Promise.resolve({ data: fn === 'claim_background_jobs' ? jobs : null, error });
      },
      fetchBytes: (url) => {
        fetched.push(url);
        if (over.errors?.[url]) return Promise.reject(over.errors[url]);
        const body = files[url];
        return body == null ? Promise.reject(new Error('http_503')) : Promise.resolve(new TextEncoder().encode(body));
      },
    });
  return { run, calls, fetched };
}

Deno.test('沒有任務：不連任何網站', async () => {
  const t = setup({ jobs: 0 });
  assertEquals(await t.run(), { claimed: 0, done: 0, failed: 0 });
  assertEquals(t.fetched, []);
});

Deno.test('抓四個檔案，整年交給 save_calendar_days', async () => {
  const t = setup();
  assertEquals(await t.run(), { claimed: 1, done: 1, failed: 0 });
  assertEquals(t.calls.map((c) => c.fn), ['claim_background_jobs', 'save_calendar_days']);
  const { p_days, p_job } = t.calls[1].args as { p_days: CalendarDay[]; p_job: string };
  assertEquals([p_job, p_days.length, p_days[0].solar_term, p_days[0].day_off], ['j1', 365, '小寒', false]);
});

Deno.test('抓不到：不寫資料，照退避重試', async () => {
  const t = setup({ files: { [OFFICE_URL]: null } });
  assertEquals(await t.run(), { claimed: 1, done: 0, failed: 1 });
  assertEquals(t.calls.map((c) => c.fn), ['claim_background_jobs', 'fail_background_job']);
  assertEquals(t.calls[1].args, { p_id: 'j1', p_code: 'fetch_failed:http_503:www.dgpa.gov.tw', p_retry: true });
});

Deno.test('抓不到的原因只留分類，不帶網址', async () => {
  const cases: [Error, string][] = [
    [new DOMException('逾時', 'TimeoutError'), 'timeout'],
    [new TypeError('error sending request for url (https://example): invalid peer certificate: UnknownIssuer'), 'tls'],
    [new TypeError('error sending request for url (https://example): connection reset'), 'network'],
  ];
  for (const [error, reason] of cases) {
    const t = setup({ errors: { [DGPA_DATASET_URL]: error } });
    await t.run();
    assertEquals(t.calls[1].args.p_code, `fetch_failed:${reason}:data.gov.tw`);
  }
});

Deno.test('寫入失敗：任務記失敗', async () => {
  const t = setup({ saveError: '23514' });
  assertEquals(await t.run(), { claimed: 1, done: 0, failed: 1 });
  assertEquals(t.calls[2].args.p_code, 'save_calendar_days:23514');
});
