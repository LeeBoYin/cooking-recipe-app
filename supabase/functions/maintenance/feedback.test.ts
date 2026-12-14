import { assertEquals } from 'jsr:@std/assert@1';
import { removeAllStale, STALE_BATCH } from './feedback.ts';

function fake(total: number, deletable = true) {
  let left = Array.from({ length: total }, (_, i) => `f${i}`);
  let lists = 0;
  return {
    calls: () => lists,
    list: (limit: number) => (lists++, Promise.resolve(left.slice(0, limit))),
    remove: (paths: string[]) => {
      if (!deletable) return Promise.resolve(0);
      left = left.filter((p) => !paths.includes(p));
      return Promise.resolve(paths.length);
    },
  };
}

Deno.test('沒有要刪的：不呼叫刪除', async () => {
  assertEquals(await removeAllStale(fake(0)), 0);
});

Deno.test('超過一批：分批刪完', async () => {
  const f = fake(STALE_BATCH * 2 + 5);
  assertEquals(await removeAllStale(f), STALE_BATCH * 2 + 5);
  assertEquals(f.calls(), 3);
});

Deno.test('刪不掉就停，不會一直重試', async () => {
  const f = fake(STALE_BATCH * 3, false);
  assertEquals(await removeAllStale(f), 0);
  assertEquals(f.calls(), 1);
});
