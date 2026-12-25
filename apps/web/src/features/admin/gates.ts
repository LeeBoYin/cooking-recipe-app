// 18 第三節的門檻。數字每月看一次、照實際資料調整：改這裡，18 第三節與 14 第二節一起改。
import type { AdminGates } from '../../data/admin.ts';

export interface GateItem {
  id: 'activeL1' | 'weekly' | 'dishes2' | 'continues' | 'activeOrTotal' | 'dishes3' | 'chains';
  // 目前的次數；activeOrTotal 有兩個數字（在用的人、累計紀錄），其他是一個
  values: readonly number[];
  thresholds: readonly number[];
  met: boolean;
}

export interface Gate {
  id: 'l1' | 'l2';
  items: readonly GateItem[];
  required: number; // 要達到幾項
  metCount: number;
  met: boolean;
}

function single(id: GateItem['id'], value: number, threshold: number): GateItem {
  return { id, values: [value], thresholds: [threshold], met: value >= threshold };
}

function gate(id: Gate['id'], items: GateItem[], required: number): Gate {
  const metCount = items.filter((i) => i.met).length;
  return { id, items, required, metCount, met: metCount >= required };
}

export function evaluateGates(g: AdminGates): Gate[] {
  const weekly = g.weekly_cooks.map((w) => w.cooks);
  return [
    gate(
      'l1',
      [
        single('activeL1', g.active_users, 15),
        { id: 'weekly', values: weekly, thresholds: [10], met: weekly.length === 4 && weekly.every((n) => n >= 10) },
        single('dishes2', g.dishes_by_2, 5),
        single('continues', g.continue_cooks, 5),
      ],
      4,
    ),
    gate(
      'l2',
      [
        {
          id: 'activeOrTotal',
          values: [g.active_users, g.total_cooks],
          thresholds: [30, 500],
          met: g.active_users >= 30 || g.total_cooks >= 500,
        },
        single('dishes3', g.dishes_by_3, 10),
        single('chains', g.second_gen_chains, 3),
      ],
      2,
    ),
  ];
}

// 離門檻多近（0～1）：連續四週看最少的那一週，擇一的看比較接近的那一個
export function gateProgress(i: GateItem): number {
  if (i.met) return 1;
  const shares = i.values.map((v, n) => v / (i.thresholds[n] ?? i.thresholds[0]!));
  return shares.length === 0 ? 0 : i.id === 'weekly' ? Math.min(...shares) : Math.max(...shares);
}
