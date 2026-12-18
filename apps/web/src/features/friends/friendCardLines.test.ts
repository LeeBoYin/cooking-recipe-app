import { describe, expect, it } from 'vitest';
import type { FriendCardItem, FriendCardLine } from '../../data/friends.ts';
import { joinedText, lineMeta, linePath, lineThumb } from './friendCardLines.ts';

const item = (over: Partial<FriendCardItem> = {}): FriendCardItem => ({ cookId: 'c', wishId: null, thumbPath: null, thumbUrl: null, ...over });
const line = (over: Partial<FriendCardLine> = {}): FriendCardLine => ({
  kind: 'they_cooked_i_want',
  dishName: '紅燒肉',
  theirs: item({ thumbPath: 't.webp' }),
  mine: item({ cookId: null, wishId: 'w', thumbPath: 'm.webp' }),
  at: '2026-12-17T08:00:00+08:00',
  ...over,
});
const NOW = new Date('2026-12-18T12:00:00+08:00');

describe('lineMeta', () => {
  const meta = (over: Partial<FriendCardLine> = {}) => lineMeta(line(over), NOW);
  it('30 天內：關係接上日期', () => {
    expect(meta()).toBe('做了你想做的・昨天');
    expect(meta({ kind: 'both_want' })).toBe('你們都想做・昨天');
    expect(meta({ kind: 'cooked', mine: null })).toBe('做過・昨天');
    expect(meta({ kind: 'wants', mine: null })).toBe('想做・昨天');
  });
  it('剛好 30 天還寫、超過 30 天不寫日期', () => {
    expect(meta({ at: '2026-11-18T12:00:00+08:00' })).toBe('做了你想做的・11 月 18 日');
    expect(meta({ at: '2026-11-17T12:00:00+08:00' })).toBe('做了你想做的');
  });
  it('其他關係的文字', () => {
    expect(meta({ kind: 'i_cooked_they_want', at: '2020-01-01T00:00:00Z' })).toBe('想做你做過的');
    expect(meta({ kind: 'both_cooked', at: '2020-01-01T00:00:00Z' })).toBe('你們都做過');
  });
});

describe('joinedText', () => {
  it('今年只寫月份，往年加上年份', () => {
    expect(joinedText('2026-12-03T12:00:00+08:00', NOW)).toBe('12 月加入煮啥');
    expect(joinedText('2025-11-20T12:00:00+08:00', NOW)).toBe('2025 年 11 月加入煮啥');
    expect(joinedText('', NOW)).toBeNull();
  });
});

describe('lineThumb', () => {
  const wish = (over: Partial<FriendCardItem> = {}) => item({ cookId: null, wishId: 'w', ...over });
  it('放他的那一筆', () => {
    expect(lineThumb(line()).item.thumbPath).toBe('t.webp');
    expect(lineThumb(line({ kind: 'both_cooked', mine: item({ thumbPath: 'm.webp' }) })).item.thumbPath).toBe('t.webp');
    expect(lineThumb(line({ kind: 'i_cooked_they_want', theirs: wish({ thumbUrl: 'https://x/a.jpg' }), mine: item({ thumbPath: 'm.webp' }) })).item.thumbUrl).toBe('https://x/a.jpg');
  });
  it('他沒有縮圖才放我的', () => {
    const l = lineThumb(line({ kind: 'i_cooked_they_want', theirs: wish(), mine: item({ thumbPath: 'm.webp' }) }));
    expect(l.item.thumbPath).toBe('m.webp');
    expect(l.icon).toBe('pot');
  });
  it('都做過、他沒有縮圖：放圖示，不放我的', () => {
    const l = lineThumb(line({ kind: 'both_cooked', theirs: wish(), mine: item({ thumbPath: 'm.webp' }) }));
    expect(l.item.thumbPath).toBeNull();
    expect(l.icon).toBe('bulb');
  });
  it('都沒有縮圖：紀錄用鍋子、想做用燈泡', () => {
    expect(lineThumb(line({ theirs: item(), mine: wish() })).icon).toBe('pot');
    expect(lineThumb(line({ kind: 'wants', mine: null, theirs: wish() })).icon).toBe('bulb');
  });
});

describe('linePath', () => {
  const wish = item({ cookId: null, wishId: 'w9' });
  it('做過的進他的紀錄', () => {
    for (const kind of ['they_cooked_i_want', 'both_cooked', 'cooked'] as const) expect(linePath(line({ kind, theirs: item({ cookId: 'c9' }) }))).toBe('/cook/c9');
  });
  it('想做的進他的想做；只標成做過了的也是', () => {
    for (const kind of ['i_cooked_they_want', 'both_want', 'wants', 'both_cooked'] as const) expect(linePath(line({ kind, theirs: wish }))).toBe('/post/w9');
  });
});
