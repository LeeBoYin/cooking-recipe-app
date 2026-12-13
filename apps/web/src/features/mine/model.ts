// 「我的菜」「成長紀錄」的純邏輯（文字組合、排序）；畫面與資料請求不放這裡，方便測試。
import type { MyDish, VersionHistoryEntry } from '../../data/cooks.ts';
import { calendarDaysBetween, t } from '../../i18n/index.ts';

// 'YYYY-MM-DD' → 今天、昨天、前天，再早是「12 月 1 日」；不是今年的加上年份。
// 月日直接拆字串，不經過 Date，避免時區位移
export function dayLabel(ymd: string, now = new Date()): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const days = calendarDaysBetween(new Date(y ?? 0, (m ?? 1) - 1, d ?? 1), now);
  if (days === 0) return t('time.today');
  if (days === 1) return t('time.yesterday');
  if (days === 2) return t('time.dayBeforeYesterday');
  const md = t('mine.day', { month: m ?? 0, day: d ?? 0 });
  return y === now.getFullYear() ? md : t('mine.dayWithYear', { year: y ?? 0, day: md });
}

// 照片牆的月份分隔線：'YYYY-MM-DD' → 「11 月」，不是今年的寫「2025 年 11 月」
export function monthLabel(ymd: string, now = new Date()): string {
  const [y, m] = ymd.split('-').map(Number);
  return y === now.getFullYear() ? t('mine.month', { month: m ?? 0 }) : t('mine.monthWithYear', { year: y ?? 0, month: m ?? 0 });
}

// 依做的月份分段；清單本來就由新到舊，相鄰同月併在一起
export function groupByMonth<T>(items: readonly T[], dayOf: (item: T) => string): { month: string; items: T[] }[] {
  const groups: { month: string; items: T[] }[] = [];
  for (const item of items) {
    const month = dayOf(item).slice(0, 7);
    const last = groups[groups.length - 1];
    if (last?.month === month) last.items.push(item);
    else groups.push({ month, items: [item] });
  }
  return groups;
}

// 方格底下的一行小字：只做過一次是「做過一次」；有好幾個版本列出名字；否則是最近一次的日期
export function dishSubtitle(dish: MyDish, now = new Date()): string {
  if (dish.versions.length > 1) {
    return t('mine.subtitle.versions', { count: dish.versions.length, names: dish.versions.map((v) => v.name).join('、') });
  }
  if (dish.cook_count <= 1) return t('mine.subtitle.first');
  return t('mine.subtitle.last', { day: dayLabel(dish.last_cooked_on, now) });
}

// 方格的封面有沒有星號：封面那一筆是標星的那次
export const isStarredCover = (dish: MyDish): boolean => dish.versions.some((v) => v.starred);

// 成長紀錄上方大圖：標星的那次，沒有星就是最近一次（history 由新到舊）
export function pickFeatured(history: readonly VersionHistoryEntry[]): VersionHistoryEntry | null {
  return history.find((h) => h.is_starred) ?? history[0] ?? null;
}

// 這是這個版本的第幾次做（history 由新到舊、只含已發佈沒刪除的）
export function cookOrdinal(history: readonly VersionHistoryEntry[], cookId: string): number | null {
  const index = history.findIndex((h) => h.cook_id === cookId);
  return index < 0 ? null : history.length - index;
}

// 時間軸上的一句話：做法和心得的第一行，沒寫就用菜名
export function oneLiner(entry: Pick<VersionHistoryEntry, 'body' | 'title'>): string {
  const first = (entry.body ?? '').split('\n').find((l) => l.trim() !== '');
  // 清單行不顯示行首的符號
  const text = first?.trim().replace(/^(?:-|\d{1,3}\.)[ \t]+/, '').trim();
  return text ? text : entry.title;
}

// 屬於同一道菜（同一組）的版本，用來在成長紀錄上切換
export function findGroupByVersion(dishes: readonly MyDish[], versionId: string): MyDish | null {
  return dishes.find((d) => d.versions.some((v) => v.version_id === versionId)) ?? null;
}

// 時間戳記（資料庫的 updated_at 等）→ 當地的「12 月 1 日」
export function dayLabelFromTimestamp(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return dayLabel(`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, now);
}
