// 時節卡畫面的純函式：台灣的年月、上下個月、日期的寫法、這個月的日子與當季食材怎麼從字典挑。
import type { Holiday, SeasonalItem, TaiwanCalendar } from '@zhusha/dishes';

export type YearMonth = { year: number; month: number };

// 台灣現在是哪一年哪一月（季節、節日一律用台灣的日曆）
export function taiwanMonth(now = new Date()): YearMonth {
  const [year, month] = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit' })
    .format(now)
    .split('-')
    .map(Number);
  return { year: year!, month: month! };
}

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

// '2026-12-22' → '12/22（二）'
export function shortDate(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()}（${WEEKDAYS[d.getUTCDay()]}）`;
}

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

const GROUPS = ['vegetable', 'fruit', 'seafood'] as const;

// 這個月的當季食材，蔬菜、水果、海鮮分組；沒有的組不出現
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
