import { QueryClient, type InfiniteData } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FeedPage } from '../../data/feed.ts';

// 手機的 IndexedDB 用 Map 代替；重新載入模組就像重開 App。block 讓下一次寫入停在途中
const db = vi.hoisted(() => ({ data: new Map<string, unknown>(), broken: false, block: null as Promise<void> | null, reads: null as Promise<void> | null }));
vi.mock('idb-keyval', () => {
  const guard = () => {
    if (db.broken) throw new Error('blocked');
  };
  return {
    createStore: guard,
    get: async (k: string) => (guard(), await db.reads, db.data.get(k)),
    set: async (k: string, v: unknown) => {
      guard();
      await db.block;
      db.data.set(k, structuredClone(v));
    },
    del: async (k: string) => (guard(), void db.data.delete(k)),
    clear: async () => (guard(), db.data.clear()),
  };
});
vi.mock('../../data/supabase.ts', () => ({ supabase: () => ({ auth: { signOut: async () => undefined } }) }));

const A = 'user-a';
const B = 'user-b';
const feedKey = (u: string) => ['published-cooks', 'feed', u];
const feedPage = (title: string): FeedPage => ({
  items: [{ kind: 'cook', postId: 'p1', title, publishedAt: '2026-12-01' } as never],
  next: { publishedAt: '2026-12-01', id: 'p1' },
  avatars: { friend: 'path/friend.webp' },
});
const infinite = <T,>(page: T) => ({ pages: [page], pageParams: [null] });
const settings = (user_id: string) => ({ user_id, onboarding_completed_at: '2026-01-01' });

async function openApp() {
  vi.resetModules();
  const last = await import('./lastScreen.ts');
  const auth = await import('../../data/auth.ts');
  const qc = new QueryClient();
  last.startLastScreen(qc);
  return { last, auth, qc };
}
const flush = () => vi.advanceTimersByTimeAsync(0);
const saved = () => db.data.get('last') as Record<string, { at: number; data: never }> | undefined;
const shown = (qc: QueryClient, u = A) => qc.getQueryData<InfiniteData<FeedPage>>(feedKey(u))?.pages[0];

/** 開一次 App，以 user 讀到動態並存起來 */
async function useApp(user = A, title = '滷肉飯') {
  const app = await openApp();
  await flush();
  app.last.placeLastScreen(user);
  app.qc.setQueryData(feedKey(user), infinite(feedPage(title)));
  app.qc.setQueryData(['post-social', 'p1'], { reactions: [], reactorCount: 0, commentCount: 1, previewComments: [] });
  app.qc.setQueryData(['me', 'settings'], settings(user));
  await vi.advanceTimersByTimeAsync(1000);
  return app;
}

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-17T08:00:00Z') });
  vi.stubGlobal('window', { location: { pathname: '/' } });
  db.data.clear();
  db.broken = false;
  db.block = null;
  db.reads = null;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('存什麼', () => {
  it('只存白名單的；草稿、通知、留言全文、好友不存，心得也不跟著我的菜存', async () => {
    const { qc } = await useApp();
    qc.setQueryData(['published-cooks', A], infinite({ items: [{ cook: { id: 'c1', title: '滷肉飯', body: '秘密的心得' }, photos: [] }], next: null }));
    qc.setQueryData(['my-dishes'], [{ group_key: 'g', versions: [] }]);
    qc.setQueryData(['wishes'], [{ id: 'w1', title: '味噌湯', companions: {} }]);
    qc.setQueryData(['wish-collections'], [{ id: 'l1', name: '週末', coverWishIds: ['w1'] }]);
    qc.setQueryData(['me', 'identity'], { user_id: A });
    qc.setQueryData(['avatar', A], { thumb_path: 'me.webp' });
    for (const key of [['drafts'], ['wish-collection-items'], ['trash', 'wishes'], ['notifications'], ['comments', 'p1'], ['friends'], ['avatar', 'stranger'], ['published-cooks', 'person', 'x']]) {
      qc.setQueryData(key, [{ text: '不該存的' }]);
    }
    await vi.advanceTimersByTimeAsync(1000);
    expect(Object.keys(saved()!).sort()).toEqual(['avatar', 'build', 'collections', 'cooks', 'dishes', 'feed', 'identity', 'settings', 'userId', 'wishes']);
    const text = JSON.stringify(saved());
    expect(text).not.toContain('不該存的');
    expect(text).not.toContain('秘密的心得');
  });
  it('還沒放行（沒有登入的人）時不存', async () => {
    const { qc } = await openApp();
    await flush();
    qc.setQueryData(['me', 'settings'], settings(A));
    await vi.advanceTimersByTimeAsync(1000);
    expect(db.data.size).toBe(0);
  });
});

describe('打開時放回去', () => {
  it('放進快取，標成要重讀，時間是上次讀到的時間', async () => {
    await useApp();
    const at = saved()!.feed!.at;
    vi.advanceTimersByTime(5000);
    const { last, qc } = await openApp();
    await flush();
    last.placeLastScreen(A);
    expect(shown(qc)).toMatchObject({ last: 'shown', next: null, items: [{ title: '滷肉飯' }] });
    for (const key of [feedKey(A), ['me', 'settings'], ['post-social', 'p1']]) {
      expect(qc.getQueryState(key), String(key)).toMatchObject({ isInvalidated: true });
      expect(qc.getQueryState(key)!.dataUpdatedAt).toBeLessThanOrEqual(at);
    }
    // 放回去之後，一般的讀取照樣會去問雲端
    const read = vi.fn().mockResolvedValue(settings(A));
    await qc.prefetchQuery({ queryKey: ['me', 'settings'], queryFn: read, staleTime: 5 * 60_000 });
    expect(read).toHaveBeenCalledTimes(1);
  });
  it('手機讀得慢：雲端先到的不會被蓋掉', async () => {
    await useApp();
    let release!: () => void;
    db.reads = new Promise((r) => (release = r));
    const { last, qc } = await openApp();
    last.placeLastScreen(A);
    expect(shown(qc)).toBeUndefined();
    qc.setQueryData(feedKey(A), infinite(feedPage('新的')));
    release();
    await flush();
    expect(shown(qc)).toMatchObject({ items: [{ title: '新的' }] });
    expect(shown(qc)?.last).toBeUndefined();
    expect(qc.getQueryData(['me', 'settings'])).toBeDefined();
  });
  it('一直沒重讀成功：時間不會往後延，滿 24 小時就不用並刪掉', async () => {
    await useApp();
    for (const hours of [10, 10]) {
      vi.advanceTimersByTime(hours * 3_600_000);
      const { last, qc } = await openApp();
      await flush();
      last.placeLastScreen(A);
      await vi.advanceTimersByTimeAsync(1000);
      expect(shown(qc)).toBeDefined();
    }
    vi.advanceTimersByTime(4 * 3_600_000);
    const { last, qc } = await openApp();
    await flush();
    expect(db.data.size).toBe(0);
    last.placeLastScreen(A);
    expect(shown(qc)).toBeUndefined();
  });
  it('換了版本、格式壞掉：不用並刪掉', async () => {
    const { last } = await useApp();
    const good = saved() as object;
    const now = Date.now();
    expect(last.usable(good, __BUILD_ID__, now)).toEqual(good);
    expect(last.usable(good, 'other', now)).toBeNull();
    for (const bad of ['x', null, [], {}, { ...good, userId: 1 }, { build: __BUILD_ID__, userId: A, feed: { at: now, data: { page: { items: [{}] }, social: {} } } }]) {
      expect(last.usable(bad, __BUILD_ID__, now)).toBeNull();
      db.data.set('last', bad);
      await openApp();
      await flush();
      expect(db.data.size).toBe(0);
    }
    // 只有一種壞掉：其他的照用
    expect(last.usable({ ...good, identity: { at: now, data: 'x' } }, __BUILD_ID__, now)).toEqual(good);
  });
  it('瀏覽器擋住 IndexedDB：照平常的流程，不丟錯', async () => {
    db.broken = true;
    const { qc } = await useApp();
    expect(shown(qc)).toMatchObject({ items: [{ title: '滷肉飯' }] });
  });
});

describe('想做', () => {
  it('放回去之後照樣重讀；清空了就不再留在手機', async () => {
    const { qc } = await useApp();
    qc.setQueryData(['wishes'], [{ id: 'w1', title: '味噌湯', companions: {} }]);
    await vi.advanceTimersByTimeAsync(1000);
    const next = await openApp();
    await flush();
    next.last.placeLastScreen(A);
    expect(next.qc.getQueryData(['wishes'])).toMatchObject([{ title: '味噌湯' }]);
    const read = vi.fn().mockResolvedValue([]);
    await next.qc.prefetchQuery({ queryKey: ['wishes'], queryFn: read, staleTime: Infinity });
    expect(read).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(saved()!.wishes).toBeUndefined();
  });
});

describe('清掉', () => {
  it('登出：手機上的刪掉，排好還沒寫的也不寫', async () => {
    const { qc, auth } = await useApp();
    qc.setQueryData(['me', 'settings'], { ...settings(A), feed_order: 'x' });
    await auth.signOut();
    await vi.advanceTimersByTimeAsync(5000);
    expect(db.data.size).toBe(0);
  });
  it('登出時寫入還在途中：寫完之後一樣刪掉', async () => {
    const { qc, auth } = await useApp();
    let release!: () => void;
    db.block = new Promise((r) => (release = r));
    qc.setQueryData(['me', 'settings'], { ...settings(A), feed_order: 'x' });
    await vi.advanceTimersByTimeAsync(1000);
    await auth.signOut();
    release();
    await flush();
    expect(db.data.size).toBe(0);
  });
  it('登出時還在讀：讀到的不會放出來', async () => {
    await useApp();
    let release!: () => void;
    db.reads = new Promise((r) => (release = r));
    const { last, qc } = await openApp();
    last.clearLastScreen();
    last.placeLastScreen(A);
    release();
    await flush();
    expect(shown(qc)).toBeUndefined();
    expect(db.data.size).toBe(0);
  });
  it('換帳號：上一個人的不放出來，也刪掉', async () => {
    await useApp(A);
    const { last, qc } = await openApp();
    await flush();
    last.placeLastScreen(B);
    await flush();
    expect(qc.getQueryCache().getAll()).toHaveLength(0);
    expect(db.data.size).toBe(0);
    // 之後存的是 B 的
    qc.setQueryData(['me', 'settings'], settings(B));
    await vi.advanceTimersByTimeAsync(1000);
    expect(saved()).toMatchObject({ userId: B });
    expect(JSON.stringify(saved())).not.toContain(A);
  });
});
