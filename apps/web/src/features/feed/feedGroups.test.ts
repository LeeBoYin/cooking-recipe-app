import { describe, expect, it } from 'vitest';
import type { FeedCookItem, FeedItem, FeedWishItem } from '../../data/feed.ts';
import { feedDay, groupFeed, recapInOneGroup, wallRows, type FeedEntry, type GroupOptions } from './feedGroups.ts';

// 本機時間（不帶時區）：換日照看的人的時區
const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute).toISOString();
const base = (postId: string, publishedAt: string, authorId: string) => ({ postId, publishedAt, authorId, authorName: authorId });
const cook = (id: string, when: string, author = 'mei', more: Partial<FeedCookItem> = {}) =>
  ({ ...base(id, when, author), kind: 'cook', invitedMe: false, firstShare: false, ...more }) as FeedCookItem;
const wish = (id: string, when: string, author = 'mei') => ({ ...base(id, when, author), kind: 'wish' }) as FeedWishItem;

const options: GroupOptions = { me: 'me', enabled: true, seen: null, next: null };
const group = (items: FeedItem[], more: Partial<GroupOptions> = {}) => groupFeed(items, { ...options, ...more });
// 收合的寫成 [a b c]，其他寫編號
const shape = (entries: FeedEntry[]) =>
  entries.map((e) => (e.type === 'single' ? e.item.postId : `[${e.items.map((i) => i.postId).join(' ')}]`)).join(' ');

describe('feedDay', () => {
  it('清晨 5 點換日', () => {
    expect(feedDay(at(11, 1))).toBe(feedDay(at(10, 23)));
    expect(feedDay(at(11, 4, 59))).toBe(feedDay(at(10, 12)));
    expect(feedDay(at(11, 5))).not.toBe(feedDay(at(10, 12)));
  });
});

describe('groupFeed', () => {
  const three = [cook('c', at(10, 20)), cook('b', at(10, 19)), cook('a', at(10, 18))];

  it('3 則以上收成一張，1、2 則照舊', () => {
    expect(shape(group(three))).toBe('[c b a]');
    expect(shape(group(three.slice(1)))).toBe('b a');
  });

  it('跨清晨 5 點的分開算，凌晨的算前一天', () => {
    expect(shape(group([cook('c', at(11, 1)), cook('b', at(10, 19)), cook('a', at(10, 18))]))).toBe('[c b a]');
    expect(shape(group([cook('c', at(11, 6)), cook('b', at(10, 19)), cook('a', at(10, 18))]))).toBe('c b a');
  });

  it('中間夾了別人的也照收，放在排最前面那一則的位置', () => {
    const items = [cook('x', at(10, 21), 'jay'), three[0]!, cook('y', at(10, 19, 30), 'jay'), three[1]!, three[2]!];
    expect(shape(group(items))).toBe('x [c b a] y');
  });

  it('紀錄和想做各收各的', () => {
    const wishes = [wish('w3', at(10, 17)), wish('w2', at(10, 16)), wish('w1', at(10, 15))];
    expect(shape(group([...three, ...wishes]))).toBe('[c b a] [w3 w2 w1]');
    expect(shape(group([three[0]!, three[1]!, wishes[0]!, wishes[1]!]))).toBe('c b w3 w2');
  });

  it('「特地請你來看」獨立一張，不算進 3 則；歡迎卡片和時節卡不收', () => {
    const invited = cook('i', at(10, 21), 'mei', { invitedMe: true });
    expect(shape(group([invited, ...three]))).toBe('i [c b a]');
    expect(shape(group([invited, three[0]!, three[1]!]))).toBe('i c b');
    const others = ['member_joined', 'seasonal'].flatMap((kind) =>
      [1, 2, 3].map((n) => ({ ...base(`${kind}${n}`, at(10, 12), 'mei'), kind }) as unknown as FeedItem),
    );
    expect(group(others).every((e) => e.type === 'single')).toBe(true);
  });

  it('還沒有朋友時不收', () => {
    expect(shape(group(three, { enabled: false }))).toBe('c b a');
  });

  it('新的排在前面，時間仍是最新那一則的', () => {
    // 照時間新到舊是 d c b a；看到 b 之後才發的是 c、d
    const items = [cook('d', at(10, 21)), ...three];
    const [entry] = group(items, { seen: { publishedAt: at(10, 19), id: 'b' } });
    expect(entry).toMatchObject({ type: 'cooks', publishedAt: at(10, 21) });
    expect(shape([entry!])).toBe('[d c b a]');
    expect([...(entry as Extract<FeedEntry, { type: 'cooks' }>).newIds].sort()).toEqual(['c', 'd']);
  });

  it('自己的、還沒記過看到哪裡的，不標新的', () => {
    const mine = three.map((i) => ({ ...i, authorId: 'me' }));
    const seen = { publishedAt: at(1, 0), id: '' };
    for (const entry of [group(mine, { seen })[0]!, group(three)[0]!]) {
      expect((entry as Extract<FeedEntry, { type: 'cooks' }>).newIds.size).toBe(0);
    }
  });

  it('「跟我有關的先」：放在排最前面那一則的位置，裡面照時間，時間寫最新的', () => {
    const [entry, after] = group([three[1]!, cook('x', at(10, 12), 'jay'), three[0]!, three[2]!]);
    expect(shape([entry!, after!])).toBe('[c b a] x');
    expect(entry).toMatchObject({ publishedAt: at(10, 20) });
  });

  describe('跨頁', () => {
    const newerDay = [cook('f', at(11, 20)), cook('e', at(11, 19)), cook('d', at(11, 18))];
    const next = (i: FeedItem) => ({ publishedAt: i.publishedAt, id: i.postId });

    it('最舊那一天還沒載完：先不畫，已經畫出來的不因下一頁改樣子', () => {
      const first = [...newerDay, cook('x', at(10, 21), 'jay'), three[0]!, three[1]!];
      const before = group(first, { next: next(three[1]!) });
      expect(shape(before)).toBe('[f e d]');
      const after = group([...first, three[2]!, cook('z', at(9, 12))]);
      expect(shape(after)).toBe('[f e d] x [c b a] z');
      expect(shape(after.slice(0, before.length))).toBe(shape(before));
    });

    it('歡迎卡片在那一天最上面時照樣先畫，之後的一起等', () => {
      const welcome = { ...base('w', at(10, 22), 'kai'), kind: 'member_joined' } as unknown as FeedItem;
      expect(shape(group([welcome, three[0]!], { next: next(three[0]!) }))).toBe('w');
    });

    it('沒有朋友時不收，也不用等', () => {
      expect(shape(group(three, { enabled: false, next: next(three[2]!) }))).toBe('c b a');
    });
  });
});

describe('recapInOneGroup', () => {
  const entries = group([cook('c', at(10, 20)), cook('b', at(10, 19)), cook('a', at(10, 18)), cook('x', at(10, 12), 'jay')]);

  it('全部在同一張收合卡片裡才算', () => {
    expect(recapInOneGroup(entries, ['a', 'b', 'c'])).toBe(true);
    expect(recapInOneGroup(entries, ['a', 'x'])).toBe(false);
    expect(recapInOneGroup(entries, ['x'])).toBe(false);
  });
});

describe('wallRows', () => {
  it('照 17 的表，每一排都排滿', () => {
    expect([3, 4, 5, 6, 7, 8].map(wallRows)).toEqual([[1, 2], [2, 2], [2, 3], [3, 3], [2, 2, 3], [2, 3, 3]]);
    expect(wallRows(9)).toEqual([3, 3, 3]);
    expect(wallRows(10)).toEqual([2, 2, 3, 3]);
    expect(wallRows(11)).toEqual([2, 3, 3, 3]);
  });
});
