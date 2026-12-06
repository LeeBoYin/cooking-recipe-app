import { assertEquals } from 'jsr:@std/assert@1';
import { refreshPage, type RefreshRow } from './refresh.ts';

const rows = (n: number, from = 0): RefreshRow[] => Array.from({ length: n }, (_, i) => ({ id: `id${from + i}`, key: `k${from + i}`, url: `https://x/${from + i}` }));

Deno.test('一頁：計數、每筆之間停一下、拿滿一頁才有下一頁', async () => {
  const slept: number[] = [];
  const statuses = ['ok', 'partial', 'failed', null] as const;
  const r = await refreshPage(
    {
      list: (after, limit) => Promise.resolve(after === null ? rows(limit) : []),
      refresh: (row) => Promise.resolve(statuses[Number(row.id.slice(2)) % 4]!),
      sleep: (ms) => (slept.push(ms), Promise.resolve()),
    },
    null,
    4,
  );
  assertEquals(r, { processed: 4, ok: 1, partial: 1, failed: 1, skipped: 1, next_after: 'id3' });
  assertEquals(slept, [1000, 1000, 1000]);
});

Deno.test('不滿一頁就是最後一頁；一筆出錯算失敗、不影響其他筆', async () => {
  const r = await refreshPage(
    {
      list: () => Promise.resolve(rows(2, 5)),
      refresh: (row) => (row.id === 'id5' ? Promise.reject(new Error('x')) : Promise.resolve('ok')),
      sleep: () => Promise.resolve(),
    },
    'id4',
    20,
  );
  assertEquals(r, { processed: 2, ok: 1, partial: 0, failed: 1, skipped: 0, next_after: null });
});
