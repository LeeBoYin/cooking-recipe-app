import { describe, expect, it } from 'vitest';
import type { AdminEngagement } from '../../data/admin.ts';
import { rate, rateLow, signals, trend } from './signals.ts';

const week = (starts_on: string, users: number, cooks: number) => ({ starts_on, users, cooks, wishes: 0, reactions: cooks, comments: 0, friendships: 0 });

// 接近試用期的樣子：31 人，好友少的人多
const data: AdminEngagement = {
  today: '2026-12-26',
  first_open_on: '2026-11-22',
  users: 31,
  daily: Array.from({ length: 35 }, (_, i) => ({ day: `d${i}`, dau: 5, wau: i < 6 ? null : i < 25 ? 10 : 20, mau: null })),
  active: { today: 1, week: 20, month: 29, installed: 12, push: 6, has_friend: 29, invited: 9, cooked: 15, continued: 3, wished: 9, responded: 20, sharers: 16, responders: 6, days: [], open_days: 0 },
  friends: { average: 4, median: 2, buckets: [1, 13, 4, 6, 5, 2, 0] },
  friendships: 62,
  invites: { created: 28, accepted: 11 },
  shared_cooks: { count: 40, answered: 35, responses: 90 },
  weekly: [week('2026-11-22', 12, 4), week('2026-11-29', 16, 14), week('2026-12-06', 20, 12), week('2026-12-13', 26, 6), week('2026-12-20', 31, 8)],
  retention: [{ week: 1, eligible: 20, returned: 15 }, { week: 4, eligible: 6, returned: 5 }],
};
const status = (e: AdminEngagement) => Object.fromEntries(signals(e).map((s) => [s.id, s.status]));

describe('哪些不錯、哪些要留意', () => {
  it('比例：差兩個人結論就會變的，不標不錯或留意', () => {
    expect(rate(9, 9, 0.4, 0.6)).toBe('few');
    expect(rate(8, 10, 0.4, 0.6)).toBe('good');
    expect(rate(7, 10, 0.4, 0.6)).toBe('ok');
    expect(rate(2, 10, 0.4, 0.6)).toBe('ok');
    expect(rate(1, 10, 0.4, 0.6)).toBe('watch');
    expect(rateLow(6, 10, 0.15, 0.4)).toBe('watch');
    expect(rateLow(5, 10, 0.15, 0.4)).toBe('ok');
    expect(rateLow(0, 20, 0.15, 0.4)).toBe('good');
  });

  it('次數：差得夠多才算變多或變少', () => {
    expect(trend(4, 5)).toBe('few');
    expect(trend(12, 10)).toBe('ok');
    expect(trend(22, 20)).toBe('ok');
    expect(trend(30, 20)).toBe('good');
    expect(trend(14, 26)).toBe('watch');
    expect(trend(12, 0)).toBe('good');
  });

  it('試用期的樣子', () => {
    expect(status(data)).toEqual({
      kept1: 'good', lonely: 'watch', answered: 'good', wau: 'good', opened: 'good', cooks: 'watch', responses: 'watch',
      sharers: 'good', push: 'watch', installed: 'ok', growth: 'good', invites: 'ok',
    });
  });

  it('前一段還沒開始用 App 時不比；滿 4 週的人夠了就看滿 4 週的', () => {
    const s = status({ ...data, first_open_on: '2026-12-01', retention: [{ week: 1, eligible: 20, returned: 15 }, { week: 4, eligible: 12, returned: 0 }] });
    expect(s.cooks).toBe('few');
    expect(s.kept4).toBe('watch');
    expect(s.kept1).toBeUndefined();
  });

  it('剛開始、什麼都沒有：全部是資料太少', () => {
    const empty = { ...data, users: 1, first_open_on: null, daily: [], weekly: [], retention: [], invites: { created: 0, accepted: 0 }, shared_cooks: { count: 0, answered: 0, responses: 0 }, active: { ...data.active, month: 0 }, friends: { average: 0, median: 0, buckets: [1] } };
    expect(new Set(Object.values(status(empty)))).toEqual(new Set(['few']));
  });
});
