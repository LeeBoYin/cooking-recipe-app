import { describe, expect, it } from 'vitest';
import type { AdminGates, AdminOverview } from '../../data/admin.ts';
import { badge, capacities, formatBytes, gapText, navCounts, nextGate } from './overview.ts';

const GB = 1024 ** 3;
const base: AdminOverview = {
  registered_users: 20,
  pending_invites: 3,
  new_feedback: 0,
  ai_spent_usd: 1,
  ai_budget_usd: 18,
  storage_bytes: 0.5 * GB,
  database_bytes: 50 * 1024 ** 2,
  health_problems: [],
  seasonal_draft: null,
  unmatched_new: 0,
  open_ai_alerts: 0,
  max_users: 30,
  storage_limit_bytes: GB,
  database_limit_bytes: 500 * 1024 ** 2,
};

describe('navCounts', () => {
  it('內容是草稿加待審的菜名，系統是狀況加 AI 異常，其他頁不寫', () => {
    const o = {
      ...base,
      new_feedback: 4,
      seasonal_draft: { year: 2027, month: 1, publish_on: '2027-01-01' },
      unmatched_new: 7,
      health_problems: ['backup_stale', 'cron_failed'],
      open_ai_alerts: 1,
    };
    expect(navCounts(o)).toEqual({ feedback: 4, content: 8, system: 3 });
  });

  it('還沒讀到、資料庫還是前一版時不會壞', () => {
    expect(navCounts(undefined)).toEqual({});
    const { seasonal_draft: _s, unmatched_new: _u, open_ai_alerts: _a, max_users: _m, ...old } = base;
    expect(navCounts(old)).toEqual({ feedback: 0, content: 0, system: 0 });
    expect(capacities(old).map((c) => c.id)).toEqual(['storage', 'database', 'ai']);
  });

  it('超過 99 寫 99+', () => {
    expect([badge(99), badge(100)]).toEqual(['99', '99+']);
  });
});

describe('capacities', () => {
  const near = (o: Partial<AdminOverview>) => capacities({ ...base, ...o }).filter((c) => c.near).map((c) => c.id);

  it('人數包含待接受的邀請，剛好 80% 就標出來', () => {
    expect(near({})).toEqual([]);
    expect(near({ pending_invites: 4 })).toEqual(['users']);
    expect(near({ storage_bytes: 0.8 * GB })).toEqual(['storage']);
  });

  it('超過上限最多算滿；預算是 0 當作滿了', () => {
    expect(capacities({ ...base, ai_spent_usd: 40 })[3]).toMatchObject({ ratio: 1, near: true });
    expect(capacities({ ...base, ai_spent_usd: 0, ai_budget_usd: 0 })[3]).toMatchObject({ ratio: 1, near: true });
  });
});

it('formatBytes', () => {
  expect([formatBytes(0), formatBytes(173.4 * 1024 ** 2), formatBytes(GB), formatBytes(1.25 * GB)]).toEqual(['0 MB', '173 MB', '1 GB', '1.3 GB']);
});

describe('nextGate', () => {
  const weeks = (...counts: number[]) => counts.map((cooks, i) => ({ starts_on: `2026-11-0${i + 1}`, cooks }));
  const g: AdminGates = { active_users: 12, weekly_cooks: weeks(3, 12, 10, 4), total_cooks: 100, dishes_by_2: 5, dishes_by_3: 0, continue_cooks: 5, second_gen_chains: 0 };

  it('L1 還沒達到時列 L1 還差的', () => {
    const next = nextGate(g);
    expect(next?.id).toBe('l1');
    expect(next?.missing.map((i) => [i.id, gapText(i, ' 或 ')])).toEqual([
      ['activeL1', '12／15'],
      ['weekly', '3、12、10、4／10'],
    ]);
  });

  it('L1 達到後換 L2；都達到是 null', () => {
    const l1 = { ...g, active_users: 15, weekly_cooks: weeks(10, 10, 10, 10) };
    expect(nextGate(l1)?.missing.map((i) => gapText(i, ' 或 '))).toEqual(['15／30 或 100／500', '0／10', '0／3']);
    expect(nextGate({ ...l1, active_users: 30, second_gen_chains: 3 })).toBeNull();
  });
});
