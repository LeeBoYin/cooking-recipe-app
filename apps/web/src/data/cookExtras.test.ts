import { describe, expect, it, vi } from 'vitest';

vi.mock('./supabase.ts', () => ({ supabase: () => ({}) }));

import { toCookExtras, type RawCookExtras } from './cookExtras.ts';

const raw = (over: Partial<RawCookExtras> = {}): RawCookExtras => ({
  author_id: 'u1',
  author_name: '阿美',
  version_id: 'v1',
  sources: [],
  origin: null,
  uses: [],
  history: [],
  my_wish: null,
  my_cooked: null,
  ...over,
});

describe('toCookExtras', () => {
  it('資料庫回 null（看不到、不存在）就是 null', () => {
    expect(toCookExtras(null)).toBeNull();
    expect(toCookExtras(undefined)).toBeNull();
  });

  it('空的欄位轉成空陣列與 null', () => {
    expect(toCookExtras(raw({ sources: null, uses: null, history: null }))).toEqual({
      authorId: 'u1',
      authorName: '阿美',
      versionId: 'v1',
      sources: [],
      origin: null,
      uses: [],
      history: [],
      myWish: null,
      myCooked: null,
    });
  });

  it('接著做的來源：看得到有菜名與作者', () => {
    const x = toCookExtras(raw({ origin: { kind: 'continue', source_cook_id: 's1', visible: true, title: '紅燒肉', author_name: '阿傑' } }));
    expect(x?.origin).toEqual({ kind: 'continue', sourceCookId: 's1', visible: true, title: '紅燒肉', authorName: '阿傑' });
  });

  it('看不到來源（資料庫 visible 是 false、沒有菜名與名字）', () => {
    const x = toCookExtras(raw({ origin: { kind: 'adopt', source_cook_id: 's1', visible: false, title: null, author_name: null } }));
    expect(x?.origin).toEqual({ kind: 'adopt', sourceCookId: 's1', visible: false, title: null, authorName: null });
  });

  it('作者名字空白也當作看不到', () => {
    const x = toCookExtras(raw({ origin: { kind: 'continue', source_cook_id: 's1', visible: true, title: '紅燒肉', author_name: '' } }));
    expect(x?.origin?.visible).toBe(false);
  });

  it('我也想做、我做過同一道菜轉成畫面用的形狀', () => {
    const x = toCookExtras(
      raw({
        my_wish: { wish_id: 'w1', relation: 'from_this', added_at: '2026-12-01T00:00:00Z' },
        my_cooked: { relation: 'from_mine', last_kind: 'wish', last_id: 'l1', last_on: '2026-12-02', multiple: true },
      }),
    );
    expect(x?.myWish).toEqual({ wishId: 'w1', relation: 'from_this', addedAt: '2026-12-01T00:00:00Z' });
    // 同名、來源不同：紀錄頁還可以再收
    expect(toCookExtras(raw({ my_wish: { wish_id: 'w1', relation: 'same_name', added_at: 'x' } }))?.myWish?.relation).toBe('same_name');
    expect(x?.myCooked).toEqual({ relation: 'from_mine', lastKind: 'wish', lastId: 'l1', lastOn: '2026-12-02', multiple: true });
  });
});
