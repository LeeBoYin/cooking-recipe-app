import { assert, assertEquals, assertThrows } from 'jsr:@std/assert@1';
import {
  buildCalendarDays,
  CalendarError,
  officeCalendarUrl,
  parseLunar,
  parseOfficeCalendar,
  parseSolarTerms,
  yearsWithSolarTerms,
} from './calendar.ts';

// 各檔案的前幾列照實際下載到的樣子（氣象署的檔案開頭有 BOM、換行是 CRLF）
const TERMS = '\uFEFF日期,節氣,節氣時分\r\n2026-01-04,-,-\r\n2026-01-05,小寒,16:23\r\n2026-01-20,大寒,9:45\r\n';
const LUNAR = '\uFEFF日期,民國年,農曆年,農曆月,農曆日,星期\r\n2023-03-22,112,癸卯,閏2,1,3\r\n2026-02-17,115,丙午,1,1,2\r\n,,,,,\r\n';
const OFFICE = '\uFEFF西元日期,星期,是否放假,備註\n20260101,四,2,開國紀念日\n20260102,五,0,\n20260215,日,2,小年夜\n';

Deno.test('節氣：只留有節氣的日子，時刻補成兩位數', () => {
  assertEquals(parseSolarTerms(TERMS), [
    { date: '2026-01-05', term: '小寒', time: '16:23' },
    { date: '2026-01-20', term: '大寒', time: '09:45' },
  ]);
});

Deno.test('農曆：閏月；整列空的跳過', () => {
  assertEquals(parseLunar(LUNAR), [
    { date: '2023-03-22', month: 2, day: 1, leap: true },
    { date: '2026-02-17', month: 1, day: 1, leap: false },
  ]);
});

Deno.test('辦公日曆：2 是放假，沒有備註是 null', () => {
  assertEquals(parseOfficeCalendar(OFFICE), [
    { date: '2026-01-01', off: true, note: '開國紀念日' },
    { date: '2026-01-02', off: false, note: null },
    { date: '2026-02-15', off: true, note: '小年夜' },
  ]);
});

Deno.test('欄位改了或值看不懂：整份不收', () => {
  assertThrows(() => parseLunar('日期,農曆月,農曆日\n2026-01-01,1,1'), CalendarError, 'lunar_header');
  assertThrows(() => parseSolarTerms('<html>維護中</html>'), CalendarError, 'solar_terms_header');
  assertThrows(() => parseOfficeCalendar('西元日期,星期,是否放假,備註\n20260101,四,1,'), CalendarError, 'office_row');
});

const url = (path: string, name: string) =>
  `https://www.dgpa.gov.tw/FileConversion?filename=dgpa/files/${path}.csv&nfix=&name=${name}`;
const dataset = (...urls: string[]) => JSON.stringify({ result: { distribution: urls.map((u) => ({ resourceDownloadUrl: u })) } });

Deno.test('辦公日曆的網址：同一年取最後上傳的、不用 Google 版，沒公布回 null', () => {
  const json = dataset(
    url('202406/a', '114年中華民國政府行政機關辦公日曆表.csv'),
    url('202510/b', '114年中華民國政府行政機關辦公日曆表(1141020更新).csv'),
    url('202512/c', '114年中華民國政府行政機關辦公日曆表_Google行事曆專用.csv')
  );
  assert(officeCalendarUrl(json, 2025)?.includes('filename=dgpa/files/202510/b.csv&nfix='));
  assertEquals(officeCalendarUrl(json, 2028), null);
  for (const broken of ['<html></html>', '{"result":{}}', dataset()]) {
    assertThrows(() => officeCalendarUrl(broken, 2026), CalendarError, 'dgpa_dataset_changed');
  }
});

const TERM_NAMES = ['小寒', '大寒', '立春', '雨水', '驚蟄', '春分', '清明', '穀雨', '立夏', '小滿', '芒種', '夏至', '小暑', '大暑', '立秋', '處暑', '白露', '秋分', '寒露', '霜降', '立冬', '小雪', '大雪', '冬至'];
const datesOf = (year: number) => {
  const out: string[] = [];
  for (let t = Date.UTC(year, 0, 1); t < Date.UTC(year + 1, 0, 1); t += 86_400_000) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
};
const lunarOf = (year: number) => datesOf(year).map((date) => ({ date, month: 1, day: 1, leap: false }));
const termsOf = (year: number) => TERM_NAMES.map((term, i) => ({ date: datesOf(year)[i * 15], term, time: '12:00' }));

Deno.test('組合：有節氣的年份整年輸出；沒公布辦公日曆的年份放假留空', () => {
  const lunar = [2025, 2026, 2027].flatMap(lunarOf);
  const terms = [2026, 2027].flatMap(termsOf);
  const office = datesOf(2026).map((date) => ({ date, off: date === '2026-01-01', note: date === '2026-01-01' ? '開國紀念日' : null }));
  const days = buildCalendarDays(lunar, terms, new Map([[2026, office]]));
  assertEquals(yearsWithSolarTerms(terms), [2026, 2027]);
  assertEquals(days.length, 730);
  assertEquals(days[0], {
    date: '2026-01-01', solar_term: '小寒', solar_term_at: '12:00', lunar_month: 1, lunar_day: 1, lunar_leap: false,
    day_off: true, note: '開國紀念日',
  });
  assertEquals(days[1].day_off, false);
  assertEquals([days[1].solar_term, days[1].solar_term_at], [null, null]);
  assertEquals([days[365].date, days[365].day_off, days[365].note], ['2027-01-01', null, null]);
});

Deno.test('少一天、少一個節氣：整批丟錯', () => {
  const terms = termsOf(2026);
  assertThrows(() => buildCalendarDays(lunarOf(2026).slice(1), terms, new Map()), CalendarError, 'lunar_2026');
  assertThrows(() => buildCalendarDays(lunarOf(2026), terms.slice(1), new Map()), CalendarError, 'solar_terms_2026');
  assertThrows(
    () => buildCalendarDays(lunarOf(2026), terms, new Map([[2026, [{ date: '2026-01-01', off: true, note: null }]]])),
    CalendarError,
    'office_2026'
  );
  assertThrows(() => buildCalendarDays(lunarOf(2026), [], new Map()), CalendarError, 'no_year');
});
