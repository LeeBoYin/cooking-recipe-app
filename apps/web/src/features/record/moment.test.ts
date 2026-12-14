import { describe, expect, it } from 'vitest';
import { momentSentence, monthWhen, type CookMoment } from './moment.ts';

const now = new Date(2026, 11, 14, 12);
const wish = (createdAt: string): CookMoment => ({
  kind: 'wish_done', wish_created_at: createdAt, thumb_url: null, thumb_path: null, source: null,
});

describe('做菜的時刻的句子', () => {
  it('月份：這個月、今年、往年', () => {
    expect(monthWhen('2026-12-01', now)).toBe('這個月');
    expect(monthWhen('2026-10-01', now)).toBe('10 月');
    expect(monthWhen('2025-12-01', now)).toBe('2025 年 12 月');
  });

  it('想做做到了：今天與不是今天', () => {
    const created = new Date(2026, 9, 3).toISOString();
    expect(momentSentence(wish(created), '2026-12-14', now)).toBe('10 月放進想做，今天做到了');
    expect(momentSentence(wish(created), '2026-12-03', now)).toBe('10 月放進想做，12 月 3 日做到了');
  });

  it('第二次做', () => {
    const moment: CookMoment = { kind: 'second_time', cooked_on: '2026-09-20', thumb_path: null };
    expect(momentSentence(moment, '2026-12-14', now)).toBe('9 月第一次做，今天又做了');
    expect(momentSentence(moment, '2025-12-31', now)).toBe('9 月第一次做，2025 年 12 月 31 日又做了');
  });

  it('第一次接著朋友做：認不得名字就寫朋友', () => {
    const moment: CookMoment = { kind: 'first_continue', friend_id: null, friend_name: '阿美', thumb_path: null };
    expect(momentSentence(moment, '2026-12-14', now)).toBe('第一次接著阿美做');
    expect(momentSentence({ ...moment, friend_name: null }, '2026-12-14', now)).toBe('第一次接著朋友做');
  });
});
