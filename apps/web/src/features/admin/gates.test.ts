import { describe, expect, it } from 'vitest';
import type { AdminGates } from '../../data/admin.ts';
import { evaluateGates } from './gates.ts';

const weeks = (...counts: number[]) => counts.map((cooks, i) => ({ starts_on: `2026-11-0${i + 1}`, cooks }));

const zero: AdminGates = {
  active_users: 0,
  weekly_cooks: weeks(0, 0, 0, 0),
  total_cooks: 0,
  dishes_by_2: 0,
  dishes_by_3: 0,
  continue_cooks: 0,
  second_gen_chains: 0,
};

describe('evaluateGates', () => {
  it('都是 0 時兩個門檻都沒達到', () => {
    expect(evaluateGates(zero).map((g) => [g.id, g.metCount, g.met])).toEqual([
      ['l1', 0, false],
      ['l2', 0, false],
    ]);
  });

  it('L1 要四項都達到，剛好等於門檻算達到', () => {
    const all = { ...zero, active_users: 15, weekly_cooks: weeks(10, 10, 10, 10), dishes_by_2: 5, continue_cooks: 5 };
    expect(evaluateGates(all)[0]?.met).toBe(true);
    expect(evaluateGates({ ...all, weekly_cooks: weeks(30, 30, 9, 30) })[0]).toMatchObject({ metCount: 3, met: false });
  });

  it('L2 任兩項；在用的人和累計紀錄算同一項', () => {
    const both = { ...zero, active_users: 30, total_cooks: 500 };
    expect(evaluateGates(both)[1]).toMatchObject({ metCount: 1, met: false });
    expect(evaluateGates({ ...zero, total_cooks: 500, second_gen_chains: 3 })[1]).toMatchObject({ metCount: 2, met: true });
  });
});
