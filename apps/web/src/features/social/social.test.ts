import { describe, expect, it } from 'vitest';
import { groupReactors, type Reactor } from '../../data/social.ts';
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
    expect(visibleReactions({ reactions: [], reactorCount: 0, commentCount: 0, previewComments: [] }, 'drooling').map((x) => x.kind)).toEqual(['drooling']);
  });
  it('有人按過的全部列出，不設上限；人數多的在前，附上人數與自己有沒有按', () => {
    const reactions = [r('fire', 2), r('love', 8), r('wow', 7), r('lol', 6), r('cool', 1, true), r('clap', 3), r('yummy', 4)];
    const list = visibleReactions({ reactions, reactorCount: 0, commentCount: 0, previewComments: [] }, 'yummy');
    expect(list.map((k) => k.kind)).toEqual(['yummy', 'love', 'wow', 'lol', 'clap', 'fire', 'cool']);
    expect(list[0]).toMatchObject({ kind: 'yummy', count: 4 });
    expect(list.find((k) => k.kind === 'cool')).toMatchObject({ mine: true, count: 1 });
  });
  it('固定的那個沒人按時人數是 0', () => {
    expect(visibleReactions({ reactions: [r('fire', 1)], reactorCount: 0, commentCount: 0, previewComments: [] }, 'yummy')[0]).toMatchObject({ kind: 'yummy', count: 0, mine: false });
  });
});

describe('groupReactors', () => {
  const rows: Reactor[] = [
    { kind: 'yummy', person: 1, level: 'named', userId: 'a', name: '阿美' },
    { kind: 'fire', person: 1, level: 'named', userId: 'a', name: '阿美' },
    { kind: 'yummy', person: 2, level: 'anonymous', userId: null, name: null },
    { kind: 'fire', person: 3, level: 'self', userId: 'me', name: '我' },
  ];
  it('全部：一個人一列，按了幾種都在同一列', () => {
    const all = groupReactors(rows, 'all');
    expect(all.map((p) => p.person)).toEqual([1, 2, 3]);
    expect(all[0]?.kinds).toEqual(['yummy', 'fire']);
  });
  it('單一反應：只列按了這種的人，匿名的沒有 id 與名字', () => {
    const yummy = groupReactors(rows, 'yummy');
    expect(yummy.map((p) => p.person)).toEqual([1, 2]);
    expect(yummy[1]).toMatchObject({ userId: null, name: null, level: 'anonymous' });
  });
});
