// 「我的菜」「成長紀錄」的純邏輯（文字組合、排序）；畫面與資料請求不放這裡，方便測試。
import { inlineText } from '@zhusha/core';
import type { DraftExpiry, MyDish, VersionHistoryEntry } from '../../data/cooks.ts';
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

// 整道菜（所有版本）做過幾次、最近一次哪一天
type DishTotals = Pick<MyDish, 'cook_count' | 'last_cooked_on'>;

// 今天、昨天、前天（recent）與今年的月日和 dayLabel 一樣；往年寫短一點的 2025.1.5，窄的方格才放得下
function lastDay(ymd: string, now: Date): { day: string; recent: boolean } {
  const [y, m, d] = ymd.split('-').map(Number) as [number, number, number];
  const days = calendarDaysBetween(new Date(y, m - 1, d), now);
  const recent = days >= 0 && days <= 2; // 跨年的昨天還是寫「昨天」
  return { day: recent || y === now.getFullYear() ? dayLabel(ymd, now) : `${y}.${m}.${d}`, recent };
}

// 方格很窄：只有「今天」這種短的詞放得下「最近一次是」，日期只寫「最近」。只做過一次就只寫那一天
export function dishSubtitle(dish: DishTotals, now = new Date()): string {
  const { day, recent } = lastDay(dish.last_cooked_on, now);
  if (dish.cook_count === 1) return t('mine.subtitle.once', { day });
  return t(recent ? 'mine.subtitle.recent' : 'mine.subtitle.count', { count: dish.cook_count, day });
}

// 成長紀錄最上面夠寬，一律寫完整
export function dishSummary(dish: DishTotals, now = new Date()): string {
  const { day } = lastDay(dish.last_cooked_on, now);
  return dish.cook_count === 1 ? t('history.summary.once', { day }) : t('history.summary', { count: dish.cook_count, day });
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
  return text ? inlineText(text) : entry.title;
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

// 剩幾天以內的草稿要寫出哪一天之後會刪
const DRAFT_EXPIRY_NOTICE_DAYS = 14;
const DAY_MS = 86_400_000;

// 快到期的草稿 → 當地的「1 月 5 日」，還很久的回 null。
// 到期的時間和每日維護同一套算法：最後修改加保留天數、和「這個時間之前不刪」取比較晚的
export function draftExpiryDay(updatedAt: string, { retentionDays, notBefore }: DraftExpiry, now = new Date()): string | null {
  const expiresAt = Math.max(Date.parse(updatedAt) + retentionDays * DAY_MS, Date.parse(notBefore));
  if (expiresAt - now.getTime() > DRAFT_EXPIRY_NOTICE_DAYS * DAY_MS) return null;
  const d = new Date(expiresAt);
  return t('time.monthDay', { month: d.getMonth() + 1, day: d.getDate() });
}
