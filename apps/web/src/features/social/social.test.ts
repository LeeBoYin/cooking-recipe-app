import { describe, expect, it } from 'vitest';
import { buildThreads } from './Comments.tsx';
import { visibleReactions } from './ReactionBar.tsx';

const row = (id: string, parentId: string | null, at: string) => ({ id, userId: 'u', parentId, text: id, createdAt: at });

describe('buildThreads', () => {
  it('回覆跟在上層下面，上層依時間排', () => {
    const th = buildThreads([row('a', null, '1'), row('r1', 'a', '2'), row('b', null, '3'), row('r2', 'a', '4')]);
    expect(th.map((x) => x.parentId)).toEqual(['a', 'b']);
    expect(th[0]?.replies.map((r) => r.id)).toEqual(['r1', 'r2']);
  });
  it('上層讀不到（已刪除）時留一個空位', () => {
    const th = buildThreads([row('a', null, '1'), row('r1', 'gone', '2')]);
    expect(th.map((x) => [x.parentId, x.parent === null])).toEqual([['a', false], ['gone', true]]);
  });
});

describe('visibleReactions', () => {
  const r = (kind: string, count: number, mine = false) => ({ kind, count, mine }) as never;
  it('一直在第一個，沒人按也列出', () => {
    expect(visibleReactions(undefined, 'yummy').map((x) => x.kind)).toEqual(['yummy']);
    expect(visibleReactions({ reactions: [], commentCount: 0, latestComment: null }, 'drooling').map((x) => x.kind)).toEqual(['drooling']);
  });
  it('最多 5 種，自己按過的一定列出', () => {
    const reactions = [r('fire', 9), r('love', 8), r('wow', 7), r('lol', 6), r('cool', 1, true)];
    const kinds = visibleReactions({ reactions, commentCount: 0, latestComment: null }, 'yummy');
    expect(kinds).toHaveLength(5);
    expect(kinds.find((k) => k.kind === 'cool')?.mine).toBe(true);
    expect(kinds[0]?.kind).toBe('yummy');
  });
});
