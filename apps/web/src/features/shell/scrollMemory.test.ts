import { describe, expect, it } from 'vitest';
import { createScrollMemory, restoreScroll, type RestoreEnv, type ScrollSpot } from './scrollMemory.ts';

const spot = (pathname: string, search = '', key = pathname + search): ScrollSpot => ({ key, pathname, search });

describe('createScrollMemory', () => {
  it('分頁之間（replace）照路徑還原，即使那一筆瀏覽紀錄已經換過', () => {
    const m = createScrollMemory();
    m.save(spot('/', '', 'feed-1'), 800);
    expect(m.target('REPLACE', spot('/me'), spot('/', '', 'feed-2'))).toBe(800);
  });
  it('第一次進的分頁在最上面', () => {
    const m = createScrollMemory();
    m.save(spot('/'), 800);
    expect(m.target('REPLACE', spot('/'), spot('/wishes'))).toBe(0);
  });
  it('分頁裡切到另一段（網址參數不同）就回最上面', () => {
    const m = createScrollMemory();
    m.save(spot('/dishes', '?view=dishes'), 600);
    expect(m.target('REPLACE', spot('/'), spot('/dishes'))).toBe(0);
    expect(m.target('REPLACE', spot('/'), spot('/dishes', '?view=dishes'))).toBe(600);
  });
  it('其他的 replace 不動', () => {
    const m = createScrollMemory();
    m.save(spot('/'), 800);
    m.save(spot('/wishes'), 300);
    // 從內頁 replace 回分頁（寫完回動態、刪掉清單回想做）
    expect(m.target('REPLACE', spot('/record/1'), spot('/'))).toBeNull();
    expect(m.target('REPLACE', spot('/wishes/collections/1'), spot('/wishes'))).toBeNull();
    // 同一頁換網址參數
    expect(m.target('REPLACE', spot('/dishes'), spot('/dishes', '?view=dishes'))).toBeNull();
  });
  it('往前進在最上面，返回照那一筆瀏覽紀錄還原', () => {
    const m = createScrollMemory();
    m.save(spot('/', '', 'feed-1'), 800);
    expect(m.target('PUSH', spot('/', '', 'feed-1'), spot('/cook/1'))).toBe(0);
    expect(m.target('POP', spot('/cook/1'), spot('/', '', 'feed-1'))).toBe(800);
    expect(m.target('POP', spot('/cook/1'), spot('/', '', 'unknown'))).toBe(0);
  });
});

// 假的頁面：高度可以慢慢長高
function fakePage(height: number) {
  let maxY = height;
  let y = 0;
  const listeners = { resize: new Set<() => void>(), input: new Set<() => void>(), timeout: new Set<() => void>() };
  const on = (set: Set<() => void>) => (cb: () => void) => {
    set.add(cb);
    return () => set.delete(cb);
  };
  const env: RestoreEnv = {
    y: () => y,
    scrollTo: (top) => {
      y = Math.min(top, maxY);
    },
    onResize: on(listeners.resize),
    onUserInput: on(listeners.input),
    after: (_ms, cb) => on(listeners.timeout)(cb),
  };
  const emit = (name: keyof typeof listeners) => [...listeners[name]].forEach((cb) => cb());
  return {
    env,
    get y() {
      return y;
    },
    userScroll: (to: number) => {
      emit('input');
      y = to;
    },
    grow: (to: number) => {
      maxY = to;
      emit('resize');
    },
    timeout: () => emit('timeout'),
    watching: () => listeners.resize.size + listeners.input.size + listeners.timeout.size,
  };
}

describe('restoreScroll', () => {
  it('夠高就一次捲到，不留監聽', () => {
    const page = fakePage(2000);
    restoreScroll(800, page.env);
    expect(page.y).toBe(800);
    expect(page.watching()).toBe(0);
  });
  it('還不夠高：先到最底，長高再繼續，捲到就停', () => {
    const page = fakePage(100);
    restoreScroll(800, page.env);
    expect(page.y).toBe(100);
    page.grow(500);
    expect(page.y).toBe(500);
    page.grow(2000);
    expect(page.y).toBe(800);
    expect(page.watching()).toBe(0);
  });
  it('使用者自己捲了就不再跳', () => {
    const page = fakePage(100);
    const restore = restoreScroll(800, page.env);
    page.userScroll(30);
    page.grow(2000);
    expect(page.y).toBe(30);
    expect(restore.leave()).toBe(30);
  });
  it('等太久就停', () => {
    const page = fakePage(100);
    restoreScroll(800, page.env);
    page.timeout();
    page.grow(2000);
    expect(page.y).toBe(100);
    expect(page.watching()).toBe(0);
  });
  it('還沒捲到就離開：記原本要去的位置', () => {
    const page = fakePage(100);
    const restore = restoreScroll(800, page.env);
    expect(restore.leave()).toBe(800);
    expect(page.watching()).toBe(0);
  });
});
