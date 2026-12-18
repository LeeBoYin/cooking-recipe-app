import { describe, expect, it } from 'vitest';
import type { FriendCardItem, FriendCardLine } from '../../data/friends.ts';
import { lineMeta, linePath, lineThumbs } from './friendCardLines.ts';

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
  it('30 天內：關係接上日期', () => {
    expect(lineMeta(line(), NOW).text).toBe('做了你想做的・昨天');
    expect(lineMeta(line({ kind: 'both_want' }), NOW).text).toBe('你們都想做・昨天');
    expect(lineMeta(line({ kind: 'cooked', mine: null }), NOW).text).toBe('做了・昨天');
    expect(lineMeta(line({ kind: 'wants', mine: null }), NOW).text).toBe('想做・昨天');
  });
  it('剛好 30 天還寫、超過 30 天不寫日期', () => {
    expect(lineMeta(line({ at: '2026-11-18T12:00:00+08:00' }), NOW).text).toBe('做了你想做的・11月18日');
    expect(lineMeta(line({ at: '2026-11-17T12:00:00+08:00' }), NOW).text).toBe('做了你想做的');
  });
  it('四種關係的文字', () => {
    expect(lineMeta(line({ kind: 'i_cooked_they_want', at: '2020-01-01T00:00:00Z' }), NOW).text).toBe('想做你做過的');
    expect(lineMeta(line({ kind: 'both_cooked', at: '2020-01-01T00:00:00Z' }), NOW).text).toBe('你們都做過');
  });
});

describe('lineThumbs', () => {
  it('都做過：兩張，他的在左、我的在右', () => {
    const l = line({ kind: 'both_cooked', mine: item({ thumbPath: 'm.webp' }) });
    expect(lineThumbs(l).map((x) => x.item.thumbPath)).toEqual(['t.webp', 'm.webp']);
  });
  it('做過的那一邊', () => {
    expect(lineThumbs(line()).map((x) => x.item.thumbPath)).toEqual(['t.webp']);
    expect(lineThumbs(line({ kind: 'i_cooked_they_want', mine: item({ thumbPath: 'm.webp' }) })).map((x) => x.item.thumbPath)).toEqual(['m.webp']);
    expect(lineThumbs(line({ kind: 'cooked', mine: null })).map((x) => x.item.thumbPath)).toEqual(['t.webp']);
  });
  it('都沒做過：放他的；他沒有縮圖才放我的', () => {
    const wish = (over: Partial<FriendCardItem>) => item({ cookId: null, wishId: 'w', ...over });
    expect(lineThumbs(line({ kind: 'both_want', theirs: wish({ thumbUrl: 'https://x/a.jpg' }), mine: wish({ thumbPath: 'm.webp' }) })).map((x) => x.item.thumbUrl)).toEqual(['https://x/a.jpg']);
    const l = lineThumbs(line({ kind: 'both_want', theirs: wish({}), mine: wish({ thumbPath: 'm.webp' }) }));
    expect(l.map((x) => x.item.thumbPath)).toEqual(['m.webp']);
    expect(l[0]?.icon).toBe('bulb');
  });
  it('沒有縮圖：紀錄用鍋子、想做用燈泡', () => {
    expect(lineThumbs(line({ theirs: item() }))[0]?.icon).toBe('pot');
    expect(lineThumbs(line({ kind: 'wants', mine: null, theirs: item({ cookId: null, wishId: 'w' }) }))[0]?.icon).toBe('bulb');
  });
});

describe('linePath', () => {
  it('你們之間進「我們之間」，近況進他的那一筆', () => {
    expect(linePath('f1', line())).toBe('/people/f1?tab=us');
    expect(linePath('f1', line({ kind: 'cooked', mine: null, theirs: item({ cookId: 'c9' }) }))).toBe('/cook/c9');
    expect(linePath('f1', line({ kind: 'wants', mine: null, theirs: item({ cookId: null, wishId: 'w9' }) }))).toBe('/post/w9');
  });
});
