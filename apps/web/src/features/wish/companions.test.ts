import { describe, expect, it } from 'vitest';
import { toCompanionSummary } from '../../data/wishes.ts';
import { companionLine } from './WishCompanions.tsx';

describe('也想做、做過的一行文字', () => {
  it('沒有人就不顯示', () => {
    expect(companionLine('also', 0, [])).toBeNull();
    expect(companionLine('cooked', 0, ['阿美'])).toBeNull();
  });
  it('一位、多位、都看不到名字', () => {
    expect(companionLine('also', 1, ['阿美'])).toBe('阿美也想做這道');
    expect(companionLine('also', 2, ['阿美', '小華'])).toBe('阿美和小華也想做這道');
    expect(companionLine('also', 3, ['阿美', '小華'])).toBe('阿美、小華和其他 1 位朋友也想做這道');
    expect(companionLine('cooked', 4, ['小華'])).toBe('小華和其他 3 位朋友也做過這道');
    expect(companionLine('also', 2, [])).toBe('2 位朋友的朋友也想做這道');
  });
  it('加上你', () => {
    expect(companionLine('also', 0, [], true)).toBe('你也想做這道');
    expect(companionLine('cooked', 1, ['小華'], true)).toBe('你和小華也做過這道');
    expect(companionLine('cooked', 4, ['小華', '阿美'], true)).toBe('你、小華和其他 3 位朋友也做過這道');
  });
});

describe('名單摘要', () => {
  it('舊的回傳沒有這些欄位時當作沒有人', () => {
    expect(toCompanionSummary({})).toEqual({
      alsoCount: 0, alsoName: null, alsoNames: [], alsoUserIds: [], cookedCount: 0, cookedName: null, cookedNames: [], cookedUserIds: [],
      youAlso: false, youCooked: false, alreadyMine: false,
    });
  });
  it('舊的回傳只有一個名字', () => {
    expect(toCompanionSummary({ also_count: 1, also_name: '阿美' }).alsoNames).toEqual(['阿美']);
  });
  it('轉成駝峰', () => {
    expect(toCompanionSummary({ also_count: 2, also_name: '阿美', also_user_ids: ['u1'], already_mine: true })).toMatchObject({
      alsoCount: 2, alsoName: '阿美', alsoUserIds: ['u1'], alreadyMine: true,
    });
  });
});
