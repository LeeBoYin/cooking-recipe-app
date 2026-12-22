import { expect, it, vi } from 'vitest';
import { once } from './once.ts';

it('同時要的人等同一次，載好之後直接拿得到', async () => {
  const fetch = vi.fn(async () => 'pages');
  const o = once(fetch);
  expect(o.get()).toBeUndefined();
  await Promise.all([o.load(), o.load()]);
  await o.load();
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(o.get()).toBe('pages');
});

it('載入失敗：等的人都收到錯誤，下次再試', async () => {
  const fetch = vi.fn(async () => 'pages').mockRejectedValueOnce(new Error('offline'));
  const o = once(fetch);
  const both = await Promise.allSettled([o.load(), o.load()]);
  expect(both.map((r) => r.status)).toEqual(['rejected', 'rejected']);
  expect(o.get()).toBeUndefined();
  await expect(o.load()).resolves.toBe('pages');
});
