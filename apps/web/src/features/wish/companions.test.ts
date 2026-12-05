import { describe, expect, it } from 'vitest';
import { toCompanionSummary } from '../../data/wishes.ts';
import { companionLine } from './WishCompanions.tsx';

describe('也想做、做過的一行文字', () => {
  it('沒有人就不顯示', () => {
    expect(companionLine('also', 0, null)).toBeNull();
    expect(companionLine('cooked', 0, '阿美')).toBeNull();
  });
  it('一位、多位、都看不到名字', () => {
    expect(companionLine('also', 1, '阿美')).toBe('阿美也想做');
    expect(companionLine('also', 3, '阿美')).toBe('阿美和其他 2 人也想做');
    expect(companionLine('cooked', 1, '小華')).toBe('小華做過');
    expect(companionLine('cooked', 4, '小華')).toBe('小華和其他 3 人做過');
    expect(companionLine('also', 2, null)).toBe('2 位朋友的朋友也想做');
  });
});

describe('名單摘要', () => {
  it('舊的回傳沒有這些欄位時當作沒有人', () => {
    expect(toCompanionSummary({})).toEqual({
      alsoCount: 0, alsoName: null, alsoUserIds: [], cookedCount: 0, cookedName: null, cookedUserIds: [], alreadyMine: false,
    });
  });
  it('轉成駝峰', () => {
    expect(toCompanionSummary({ also_count: 2, also_name: '阿美', also_user_ids: ['u1'], already_mine: true })).toMatchObject({
      alsoCount: 2, alsoName: '阿美', alsoUserIds: ['u1'], alreadyMine: true,
    });
  });
});
