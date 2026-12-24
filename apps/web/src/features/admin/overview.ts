// 總覽與導覽的數字（02 N〈總覽〉、17〈後台的版面〉）：後台回來的統計怎麼變成待處理、容量與離門檻還差什麼。
import { useQuery } from '@tanstack/react-query';
import { adminApi, type AdminGates, type AdminOverview } from '../../data/admin.ts';
import { evaluateGates, type Gate, type GateItem } from './gates.ts';

// 導覽與總覽共用同一份，一分鐘內不重讀（函式會檢查資料一致性、加總所有照片，不便宜）。
// 處理完一項之後，各頁的 invalidate 會讓它馬上更新
export function useOverview() {
  return useQuery({ queryKey: ['admin', 'overview'], queryFn: adminApi.overview, retry: false, staleTime: 60_000 });
}

export type NavId = 'overview' | 'feedback' | 'friends' | 'content' | 'data' | 'system';

export function navCounts(o: AdminOverview | undefined): Partial<Record<NavId, number>> {
  if (!o) return {};
  return {
    feedback: o.new_feedback,
    content: (o.seasonal_draft ? 1 : 0) + (o.unmatched_new ?? 0),
    system: o.health_problems.length + (o.open_ai_alerts ?? 0),
  };
}

export function badge(n: number): string {
  return n > 99 ? '99+' : String(n);
}

export type CapacityId = 'users' | 'storage' | 'database' | 'ai';
export interface Capacity {
  id: CapacityId;
  used: number;
  limit: number;
  ratio: number; // 0～1，超過上限也是 1；上限是 0 當作滿了
  near: boolean; // 用到 80%
}

export function capacities(o: AdminOverview): Capacity[] {
  const rows: [CapacityId, number, number | undefined][] = [
    ['users', o.registered_users + o.pending_invites, o.max_users],
    ['storage', o.storage_bytes, o.storage_limit_bytes],
    ['database', o.database_bytes, o.database_limit_bytes],
    ['ai', o.ai_spent_usd, o.ai_budget_usd],
  ];
  return rows.flatMap(([id, used, limit]) => {
    if (limit === undefined) return [];
    const ratio = limit > 0 ? Math.min(used / limit, 1) : 1;
    return [{ id, used, limit, ratio, near: ratio >= 0.8 }];
  });
}

const MB = 1024 * 1024;

export function formatBytes(bytes: number): string {
  return bytes >= 1024 * MB ? `${Math.round((bytes / (1024 * MB)) * 10) / 10} GB` : `${Math.round(bytes / MB)} MB`;
}

// 下一個開工的門檻：L1 達到後換 L2；都達到是 null
export function nextGate(g: AdminGates): { id: Gate['id']; missing: GateItem[] } | null {
  const gate = evaluateGates(g).find((x) => !x.met);
  return gate ? { id: gate.id, missing: gate.items.filter((i) => !i.met) } : null;
}

// 還差多少：「5／15」；連續四週是「3、5、2、4／10」；擇一的是「12／30 或 100／500」
export function gapText(item: GateItem, or: string): string {
  return item.id === 'weekly'
    ? `${item.values.join('、')}／${item.thresholds[0]}`
    : item.values.map((v, i) => `${v}／${item.thresholds[i]}`).join(or);
}
