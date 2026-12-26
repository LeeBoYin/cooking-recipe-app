import { describe, expect, it, vi } from 'vitest';
import { clearSystemNotifications } from './systemNotifications.ts';

const container = (registration: unknown) => ({ getRegistration: () => Promise.resolve(registration as ServiceWorkerRegistration) });

describe('清掉通知列', () => {
  it('還在的推播全部關掉', async () => {
    const shown = [{ close: vi.fn() }, { close: vi.fn() }];
    await clearSystemNotifications(container({ getNotifications: () => Promise.resolve(shown) }));
    for (const n of shown) expect(n.close).toHaveBeenCalledOnce();
  });

  it('沒有 Service Worker、不支援或讀取失敗都不出錯', async () => {
    for (const c of [undefined, container(undefined), container({}), container({ getNotifications: () => Promise.reject(new Error('x')) })]) {
      await expect(clearSystemNotifications(c)).resolves.toBeUndefined();
    }
  });
});
