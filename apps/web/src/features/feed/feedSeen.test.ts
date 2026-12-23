import { describe, expect, it } from 'vitest';
import type { FeedItem } from '../../data/feed.ts';
import { seenPoint, unseenNewest } from './feedSeen.ts';

const item = (postId: string, day: number, authorId = 'friend') =>
  ({ kind: 'member_joined', postId, authorId, publishedAt: `2026-12-0${day}T00:00:00+00:00` }) as FeedItem;
const seen = { publishedAt: item('p', 3).publishedAt, id: 'p3' };

describe('unseenNewest', () => {
  it('不看順序，取最新的朋友動態；自己的不算', () => {
    const items = [item('p4', 4), item('p6', 6, 'me'), item('p5', 5)];
    expect(unseenNewest(items, 'me', seen)?.postId).toBe('p5');
  });
  it('最新的沒有比看到的位置新：沒有', () => {
    expect(unseenNewest([item('p3', 3), item('p2', 2)], 'me', seen)).toBeUndefined();
    expect(unseenNewest([item('p9', 9, 'me')], 'me', seen)).toBeUndefined();
  });
  it('同一個時間比編號', () => {
    expect(unseenNewest([item('p4', 3)], 'me', seen)?.postId).toBe('p4');
    expect(unseenNewest([item('p2', 3)], 'me', seen)).toBeUndefined();
    expect(unseenNewest([item('p4', 3), item('p5', 3)], 'me', seen)?.postId).toBe('p5');
  });

  it('時節卡不算新動態', () => {
    const card = { kind: 'seasonal', postId: 's', authorId: '', publishedAt: '2026-12-09T00:00:00+00:00' } as FeedItem;
    expect(unseenNewest([card], 'me', { publishedAt: '2026-12-01T00:00:00+00:00', id: 'a' })).toBeUndefined();
  });
});

describe('seenPoint', () => {
  const view = { top: 0, bottom: 800 };
  it('露出半張以上才算', () => {
    expect(seenPoint({ top: 600, bottom: 1000 }, view)).toBe(700);
    expect(seenPoint({ top: 601, bottom: 1001 }, view)).toBeNull();
    expect(seenPoint({ top: -200, bottom: 200 }, view)).toBe(100);
  });
  it('比畫面高的卡片：露出半個畫面就算', () => {
    expect(seenPoint({ top: 400, bottom: 2400 }, view)).toBe(600);
    expect(seenPoint({ top: 401, bottom: 2401 }, view)).toBeNull();
  });
  it('在畫面外', () => {
    expect(seenPoint({ top: 900, bottom: 1100 }, view)).toBeNull();
    expect(seenPoint({ top: -300, bottom: 0 }, view)).toBeNull();
  });
});
