import { describe, expect, it } from 'vitest';
import type { Friend } from '../../data/friends.ts';
import { lookFriendOrder, lookSummary } from './look.ts';

const friend = (friendId: string, displayName: string) => ({ friendId, displayName }) as Friend;
const friends = [friend('a', '阿美'), friend('b', '阿傑'), friend('c', '小華'), friend('d', 'Amy')];

describe('請朋友來看', () => {
  it('跟這道菜有關的先列：推薦你這道的在也想做前面，其他照好友清單', () => {
    const order = lookFriendOrder(friends, [{ friendId: 'c', reason: 'also' }, { friendId: 'd', reason: 'source' }]);
    expect(order.map((r) => [r.friend.friendId, r.reason])).toEqual([['d', 'source'], ['c', 'also'], ['a', null], ['b', null]]);
  });
  it('列表右邊寫勾了誰：超過兩位寫「和其他 N 位」', () => {
    expect(lookSummary(friends, [])).toBe('選朋友');
    expect(lookSummary(friends, ['b'])).toBe('阿傑');
    expect(lookSummary(friends, ['b', 'a'])).toBe('阿美、阿傑');
    expect(lookSummary(friends, ['a', 'b', 'c'])).toBe('阿美和其他 2 位');
    expect(lookSummary(friends, ['d', 'a', 'b'])).toBe('阿美和其他 2 位');
  });
  it('只算還是好友的人；好友清單還沒讀到時不寫', () => {
    expect(lookSummary(friends, ['x'])).toBe('選朋友');
    expect(lookSummary(undefined, ['a'])).toBe('');
  });
});
