// 時節卡畫面的純函式：台灣的年月、上下個月、日期的寫法、這個月的日子與當季食材怎麼從字典挑。
import type { Holiday, SeasonalItem, TaiwanCalendar } from '@zhusha/dishes';
import type { SeasonalLink } from '../../data/seasonal.ts';
import { t, tOr } from '../../i18n/index.ts';

export type YearMonth = { year: number; month: number };

// 台灣現在是哪一年哪一月（季節、節日一律用台灣的日曆）
export function taiwanMonth(now = new Date()): YearMonth {
  const [year, month] = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit' })
    .format(now)
    .split('-')
    .map(Number);
  return { year: year!, month: month! };
}

// 台灣今天的日期：'2026-12-23'
export const taiwanDate = (now = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(now);

export function shiftMonth({ year, month }: YearMonth, by: number): YearMonth {
  const index = year * 12 + (month - 1) + by;
  return { year: Math.floor(index / 12), month: (index % 12) + 1 };
}

// 網址上的年月；不合格式是 null
export function parseYearMonth(year: string | undefined, month: string | undefined): YearMonth | null {
  if (!year || !month || !/^\d{4}$/.test(year) || !/^\d{1,2}$/.test(month)) return null;
  const m = Number(month);
  return m >= 1 && m <= 12 ? { year: Number(year), month: m } : null;
}

const WEEKDAYS = '日一二三四五六';

const utc = (date: string) => new Date(`${date}T00:00:00Z`);
const weekday = (date: string) => WEEKDAYS[utc(date).getUTCDay()]!;

// 列表左邊的日期：'22'；連假 '25–27'，跨月 '1/30–2/2'
export function dayLabel(start: string, end = start): string {
  const [a, b] = [utc(start), utc(end)];
  if (start === end) return String(a.getUTCDate());
  if (a.getUTCMonth() === b.getUTCMonth()) return `${a.getUTCDate()}–${b.getUTCDate()}`;
  return `${a.getUTCMonth() + 1}/${a.getUTCDate()}–${b.getUTCMonth() + 1}/${b.getUTCDate()}`;
}

// 日期下面的星期：'週二'；連假 '週五到日'
export const weekdayLabel = (start: string, end = start) => (start === end ? `週${weekday(start)}` : `週${weekday(start)}到${weekday(end)}`);

export interface HolidayEntry {
  holiday: Holiday;
  date: string;
  dishes: string[];
}

// 這個月的節氣與節日：日期照資料庫算的，名稱、說明、應景菜照字典。字典裡沒有的（舊版字典）跳過
export function monthHolidays(
  calendar: TaiwanCalendar,
  dishNames: Record<string, string>,
  holidays: { id: string; date: string }[],
): HolidayEntry[] {
  const byId = new Map(calendar.holidays.map((h) => [h.id, h]));
  return holidays.flatMap(({ id, date }) => {
    const holiday = byId.get(id);
    return holiday ? [{ holiday, date, dishes: holiday.dishIds.flatMap((d) => dishNames[d] ?? []) }] : [];
  });
}

export interface GridDay {
  date: string;
  day: number;
  column: number; // 0 是星期一，6 是星期日
  labels: string[]; // 節氣與節日的名字
  // 連假的底色：first、last 是這一段（或這一週）的頭尾，要圓角；label 是寫「連假」的那一格
  weekend: { first: boolean; last: boolean; label: boolean } | null;
}

// 月曆的每一天。只靠年月算，日曆還沒抓到的月份也畫得出來
export function monthGrid({ year, month }: YearMonth, holidays: HolidayEntry[], longWeekends: { start: string; end: string }[]): GridDay[] {
  const count = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const prefix = `${year}-${String(month).padStart(2, '0')}-`;
  const labeled = new Set<string>(); // 已經寫過「連假」的那一段
  return Array.from({ length: count }, (_, i) => {
    const day = i + 1;
    const date = prefix + String(day).padStart(2, '0');
    const column = (utc(date).getUTCDay() + 6) % 7;
    const labels = holidays.filter((h) => h.date === date).map((h) => h.holiday.name);
    const w = longWeekends.find((x) => x.start <= date && date <= x.end);
    // 寫在第一個沒有節日名字的日子，兩行字才不會擠在一格
    const label = !!w && labels.length === 0 && !labeled.has(w.start);
    if (w && label) labeled.add(w.start);
    return {
      date, day, column, labels,
      weekend: w ? { first: date === w.start || column === 0 || day === 1, last: date === w.end || column === 6 || day === count, label } : null,
    };
  });
}

const GROUPS = ['vegetable', 'seafood', 'fruit'] as const;

// 這個月的當季食材，蔬菜、海鮮、水果分組（能料理的在前面）；沒有的組不出現
export function monthItems(calendar: TaiwanCalendar, month: number): { group: SeasonalItem['group']; items: SeasonalItem[] }[] {
  const inMonth = calendar.items.filter((i) => i.months.includes(month));
  return GROUPS.map((group) => ({ group, items: inMonth.filter((i) => i.group === group) })).filter((g) => g.items.length > 0);
}

// 所有月份：新的年在上面，年裡面照 1 月到 12 月排
export function byYear(months: YearMonth[]): { year: number; months: number[] }[] {
  const years = new Map<number, number[]>();
  for (const { year, month } of months) years.set(year, [...(years.get(year) ?? []), month]);
  return [...years].sort(([a], [b]) => b - a).map(([year, list]) => ({ year, months: list.sort((a, b) => a - b) }));
}

// 有介紹的食材（卡片可以點）。介紹還沒讀到或讀取失敗時是空的
export function guidesByName<T extends { name: string }>(guides: T[] | undefined): Map<string, T> {
  return new Map((guides ?? []).map((g) => [g.name, g]));
}

// 延伸閱讀標題下面那一行：網站名稱與年月；沒有年月就只寫網站
export function linkSource({ source, published_month }: Pick<SeasonalLink, 'source' | 'published_month'>): string {
  const [year, month] = (published_month ?? '').split('-').map(Number);
  return [tOr(`seasonal.site.${source}`, ''), year && month ? t('seasonal.heading', { year, month }) : ''].filter(Boolean).join('・');
}
