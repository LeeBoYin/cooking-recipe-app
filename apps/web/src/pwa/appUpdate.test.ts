import { afterEach, describe, expect, it, vi } from 'vitest';
import { AWAY_MS, OVERDUE_MS, PUSH_GRACE_MS, readSince, reloadWithLatest, shouldAutoUpdate, shouldPrompt } from './appUpdate.ts';

describe('回來時要不要自動換新版', () => {
  const ok = { ready: true, awayMs: AWAY_MS, online: true, editing: false, sincePushMs: Infinity };

  it('有新版、離開夠久、沒有在寫東西才換', () => {
    expect(shouldAutoUpdate(ok)).toBe(true);
  });

  it.each([
    ['沒有新版', { ready: false }],
    ['只離開一下（選照片、開相機）', { awayMs: AWAY_MS - 1 }],
    ['沒有網路', { online: false }],
    ['正在寫、還沒儲存', { editing: true }],
    ['剛點推播打開', { sincePushMs: PUSH_GRACE_MS - 1 }],
  ])('%s：不換', (_name, change) => {
    expect(shouldAutoUpdate({ ...ok, ...change })).toBe(false);
  });
});

describe('要不要顯示提示', () => {
  it('等滿 24 小時才顯示', () => {
    expect(shouldPrompt({ ready: true, takenOver: false, since: 1000 }, 1000 + OVERDUE_MS - 1)).toBe(false);
    expect(shouldPrompt({ ready: true, takenOver: false, since: 1000 }, 1000 + OVERDUE_MS)).toBe(true);
  });

  it('沒有新版就不顯示', () => {
    expect(shouldPrompt({ ready: false, takenOver: false, since: null }, Date.now())).toBe(false);
  });

  it('別的分頁已經換成新版、這一頁還沒重新載入：馬上顯示', () => {
    expect(shouldPrompt({ ready: true, takenOver: true, since: 1000 }, 1000)).toBe(true);
  });
});

describe('從什麼時候開始等', () => {
  it('手機上有記就接著算', () => {
    expect(readSince('500', 1000)).toBe(500);
  });

  it.each([null, '', 'abc', '-5', '2000'])('沒有、壞掉或在未來（%s）就從現在算', (raw) => {
    expect(readSince(raw, 1000)).toBe(1000);
  });
});

describe('出錯畫面的重新載入', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  // 假的 Service Worker：收到 SKIP_WAITING 就接手
  function fakeWorker(state: ServiceWorkerState) {
    const sw = Object.assign(new EventTarget(), {
      state,
      postMessage: vi.fn(() => sw.become('activated')),
      become(next: ServiceWorkerState) {
        sw.state = next;
        sw.dispatchEvent(new Event('statechange'));
      },
    });
    return sw;
  }

  function setup(registration: object | undefined) {
    const reload = vi.fn();
    vi.stubGlobal('window', { location: { reload }, setTimeout, clearTimeout });
    vi.stubGlobal('navigator', { serviceWorker: { getRegistration: async () => registration } });
    return reload;
  }

  it('有下載好的新版：先讓它接手，再重新載入', async () => {
    const waiting = fakeWorker('installed');
    const reload = setup({ waiting, installing: null, update: vi.fn() });
    await reloadWithLatest();
    expect(waiting.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
    expect(reload).toHaveBeenCalledOnce();
  });

  it('剛部署、還沒下載：先檢查並等下載完', async () => {
    const next = fakeWorker('installing');
    const registration = {
      waiting: null as unknown,
      installing: null as unknown,
      update: vi.fn(async () => {
        registration.installing = next;
        setTimeout(() => {
          registration.installing = null;
          registration.waiting = next;
          next.become('installed');
        }, 0);
      }),
    };
    const reload = setup(registration);
    await reloadWithLatest();
    expect(next.postMessage).toHaveBeenCalled();
    expect(reload).toHaveBeenCalledOnce();
  });

  it('沒有 Service Worker、檢查失敗：照樣重新載入', async () => {
    let reload = setup(undefined);
    await reloadWithLatest();
    expect(reload).toHaveBeenCalledOnce();

    reload = setup({ waiting: null, installing: null, update: async () => Promise.reject(new Error('offline')) });
    await reloadWithLatest();
    expect(reload).toHaveBeenCalledOnce();
  });

  it('新版一直下載不完：等一陣子就重新載入', async () => {
    vi.useFakeTimers();
    const reload = setup({ waiting: null, installing: fakeWorker('installing'), update: vi.fn() });
    const done = reloadWithLatest();
    await vi.advanceTimersByTimeAsync(10_000);
    await done;
    expect(reload).toHaveBeenCalledOnce();
  });
});
