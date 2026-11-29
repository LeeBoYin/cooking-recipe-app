// 日期都用 YYYY-MM-DD 的字串，以廚房時區的「當地日期」解讀。
export function todayIn(timeZone: string, now = new Date()): string {
  // en-CA 的日期格式剛好是 YYYY-MM-DD
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

function fromParts(y: number, m: number, d: number): string {
  return new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);
}

export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return fromParts(y, m - 1, d + days);
}

// 從 from 到 to 差幾天（to 比較早是負的）
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

// 「2026-12-03」→「12/3」；和今天不同年時帶年份「2027/1/3」
export function shortDate(date: string, today: string): string {
  const [y, m, d] = date.split('-').map(Number);
  return date.slice(0, 4) === today.slice(0, 4) ? `${m}/${d}` : `${y}/${m}/${d}`;
}

// 加幾個月；目標月份沒有那一天時（例：1/31 + 1 個月）取該月最後一天
export function addMonths(date: string, months: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const lastDay = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate();
  return fromParts(y, m - 1 + months, Math.min(d, lastDay));
}
