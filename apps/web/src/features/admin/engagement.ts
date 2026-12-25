// 社群與參與（14 第四節）：後台回來的統計怎麼變成畫面上的數字。總覽的摘要和「數據」用同一份、同一個算法。
import { useQuery } from '@tanstack/react-query';
import { adminApi, type AdminEngagement } from '../../data/admin.ts';

// 總覽與數據共用，一分鐘內不重讀
export function useEngagement() {
  return useQuery({ queryKey: ['admin', 'engagement'], queryFn: adminApi.engagement, retry: false, staleTime: 60_000 });
}

export type ActiveKind = 'dau' | 'wau' | 'mau';

// 和 days 天前比差多少；那一天還沒開始記、或記得不夠久，就沒得比
export function change(daily: AdminEngagement['daily'], kind: ActiveKind, days: number): number | null {
  const now = daily.at(-1)?.[kind];
  const before = daily.at(-1 - days)?.[kind];
  return now == null || before == null ? null : now - before;
}

export function ratio(n: number, total: number): number {
  return total > 0 ? Math.min(n / total, 1) : 0;
}

// 平均，取到小數一位；分母是 0 沒有平均
export function average(sum: number, count: number): number | null {
  return count > 0 ? Math.round((sum / count) * 10) / 10 : null;
}

// 直軸的上限：好讀的整數，至少 1；不留太多空白
export function niceMax(max: number): number {
  if (max <= 1) return 1;
  const base = 10 ** Math.floor(Math.log10(max));
  return [1, 2, 3, 4, 5, 6, 8, 10].map((n) => n * base).find((n) => n >= max) ?? max;
}

// 註冊的人上次什麼時候打開：四段加起來就是註冊人數
export function recency(e: AdminEngagement): { id: 'today' | 'week' | 'month' | 'longer'; n: number }[] {
  const { today, week, month } = e.active;
  return [
    { id: 'today', n: today },
    { id: 'week', n: week - today },
    { id: 'month', n: month - week },
    { id: 'longer', n: Math.max(e.users - month, 0) },
  ];
}

// 參與的方式：一個人只算一種，三段加起來就是最近 28 天打開過的人
export function styles(e: AdminEngagement): { id: 'sharers' | 'responders' | 'viewers'; n: number }[] {
  const { sharers, responders, month } = e.active;
  return [
    { id: 'sharers', n: sharers },
    { id: 'responders', n: responders },
    { id: 'viewers', n: month - sharers - responders },
  ];
}
