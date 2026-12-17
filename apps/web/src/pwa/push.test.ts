import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const rpc = vi.fn(async (_name: string, _args: unknown) => ({ error: null as Error | null }));
vi.mock('../data/supabase.ts', () => ({ supabase: () => ({ rpc }) }));
vi.mock('../data/track.ts', () => ({ track: vi.fn() }));
vi.mock('./install.ts', () => ({ isIos: () => false, isStandalone: () => false }));

const { disablePush, enablePush, syncPush } = await import('./push.ts');

// 假的瀏覽器：權限已經允許，訂閱記在 current
type FakeSubscription = { endpoint: string; toJSON: () => unknown; unsubscribe: () => Promise<boolean> };
let current: FakeSubscription | null;
const subscribe = vi.fn(async () => {
  current = {
    endpoint: 'https://push.example/1',
    toJSON: () => ({ endpoint: 'https://push.example/1', keys: { p256dh: 'p', auth: 'a' } }),
    unsubscribe: async () => {
      current = null;
      return true;
    },
  };
  return current;
});
const registration = { pushManager: { getSubscription: async () => current, subscribe } };
const saved = () => rpc.mock.calls.filter(([name]) => name === 'subscribe_push').length;

describe('推播訂閱', () => {
  const store = new Map<string, string>();

  beforeEach(() => {
    current = null;
    store.clear();
    rpc.mockClear();
    subscribe.mockClear();
    vi.stubEnv('VITE_VAPID_PUBLIC_KEY', 'AAAA');
    vi.stubGlobal('navigator', {
      userAgent: 'test',
      serviceWorker: { ready: Promise.resolve(registration), getRegistration: async () => registration },
    });
    vi.stubGlobal('window', { PushManager: {}, Notification: {} });
    vi.stubGlobal('Notification', { permission: 'granted' });
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('允許了卻沒有訂閱時補訂', async () => {
    await syncPush();
    expect(subscribe).toHaveBeenCalledTimes(1);
    expect(saved()).toBe(1);
  });

  it('有訂閱時把訂閱再寫一次', async () => {
    await enablePush();
    rpc.mockClear();
    await syncPush();
    expect(subscribe).toHaveBeenCalledTimes(1);
    expect(saved()).toBe(1);
  });

  it('自己關掉後，打開 App 不補訂', async () => {
    await enablePush();
    expect(await disablePush()).toBe('off');
    subscribe.mockClear();
    rpc.mockClear();
    await syncPush();
    expect(subscribe).not.toHaveBeenCalled();
    expect(saved()).toBe(0);
  });

  it('雲端那筆刪除失敗，一樣不補訂', async () => {
    await enablePush();
    rpc.mockResolvedValueOnce({ error: new Error('offline') });
    await expect(disablePush()).rejects.toThrow('offline');
    subscribe.mockClear();
    await syncPush();
    expect(subscribe).not.toHaveBeenCalled();
  });

  it('重新打開後，訂閱不見了照樣補訂', async () => {
    await enablePush();
    await disablePush();
    expect(await enablePush()).toBe('on');
    current = null; // 例如 Service Worker 被註銷過
    subscribe.mockClear();
    await syncPush();
    expect(subscribe).toHaveBeenCalledTimes(1);
  });

  it('localStorage 不能用時照樣能開關', async () => {
    const fail = () => {
      throw new Error('x');
    };
    vi.stubGlobal('localStorage', { getItem: fail, setItem: fail, removeItem: fail });
    expect(await enablePush()).toBe('on');
    expect(await disablePush()).toBe('off');
  });
});
