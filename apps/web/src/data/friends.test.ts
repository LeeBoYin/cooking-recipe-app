import { describe, expect, it, vi } from 'vitest';

const rpc = vi.fn();
vi.mock('./supabase.ts', () => ({ supabase: () => ({ rpc }) }));

import { listFriendCards, toFriendCardLine, type RawFriendCardLine } from './friends.ts';

const raw = (over: Partial<RawFriendCardLine> = {}): RawFriendCardLine => ({
  kind: 'both_cooked',
  dish_name: '水餃',
  their_cook_id: 'c1',
  their_wish_id: null,
  their_thumb_path: 'users/u/c1_thumb.webp',
  their_thumb_url: null,
  my_cook_id: null,
  my_wish_id: 'w2',
  my_thumb_path: null,
  my_thumb_url: 'https://t.example/x.jpg',
  at: '2026-12-01T00:00:00+00:00',
  ...over,
});

describe('toFriendCardLine', () => {
  it('你們之間：兩邊各一筆', () => {
    expect(toFriendCardLine(raw())).toEqual({
      kind: 'both_cooked',
      dishName: '水餃',
      theirs: { cookId: 'c1', wishId: null, thumbPath: 'users/u/c1_thumb.webp', thumbUrl: null },
      mine: { cookId: null, wishId: 'w2', thumbPath: null, thumbUrl: 'https://t.example/x.jpg' },
      at: '2026-12-01T00:00:00+00:00',
    });
  });

  it('他的近況：沒有我這一邊', () => {
    expect(toFriendCardLine(raw({ kind: 'cooked', my_wish_id: null, my_thumb_url: null })).mine).toBeNull();
  });
});

describe('listFriendCards', () => {
  it('照資料庫的順序；沒有摘要是空陣列', async () => {
    const row = { display_name: '阿美', bio: null, avatar_path: null, muted: false, look_muted: true, joined_at: '2026-12-01T00:00:00+00:00' };
    rpc.mockResolvedValue({ data: [{ ...row, friend_id: 'f2', lines: [raw()] }, { ...row, friend_id: 'f1', lines: [] }], error: null });
    const cards = await listFriendCards();
    expect(rpc).toHaveBeenCalledWith('my_friend_cards');
    expect(cards.map((c) => [c.friendId, c.lookMuted, c.lines.length])).toEqual([['f2', true, 1], ['f1', true, 0]]);
    expect(cards[0]?.joinedAt).toBe('2026-12-01T00:00:00+00:00');
  });

  it('讀不到就丟出錯誤', async () => {
    rpc.mockResolvedValue({ data: null, error: new Error('x') });
    await expect(listFriendCards()).rejects.toThrow('x');
  });
});
