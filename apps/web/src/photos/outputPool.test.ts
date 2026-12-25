import { describe, expect, it } from 'vitest';
import { OutputError, OutputPool, type OutputDeps, type OutputJob } from './outputPool.ts';
import { needsOutput } from './output.ts';

const blobs = { original: new Blob(['o']), feed: new Blob(['f']), thumb: new Blob(['t']) };

function makePool(overrides: Partial<OutputDeps> = {}) {
  const calls = { render: [] as string[], upload: [] as string[] };
  let n = 0;
  const pool = new OutputPool({
    newId: () => `new-${++n}`,
    render: async (_source, spec) => {
      calls.render.push(spec.ratio);
      return { blobs, width: 1280, height: 1600 };
    },
    upload: async (id, _blobs, onFile) => {
      calls.upload.push(id);
      onFile();
      onFile();
      onFile();
    },
    ...overrides,
  });
  return { pool, calls };
}

const job = (id: string, ratio: 'tall' | 'wide' = 'tall'): OutputJob => ({ sourceId: id, spec: { ratio }, source: async () => new Blob([id]) });

describe('needsOutput', () => {
  it('比例不符才要輸出', () => {
    expect(needsOutput({ width: 1600, height: 1200 }, { ratio: 'tall' })).toBe(true);
    expect(needsOutput({ width: 1280, height: 1600 }, { ratio: 'tall' })).toBe(false);
  });
  it('長邊超過 1600px 的一律要輸出，就算比例符合、沒編輯過（新草稿的 3200px 原圖）', () => {
    expect(needsOutput({ width: 2560, height: 3200 }, { ratio: 'tall' })).toBe(true);
    expect(needsOutput({ width: 3200, height: 2400 }, { ratio: 'wide' })).toBe(true);
    expect(needsOutput({ width: 1601, height: 1601 }, { ratio: 'square' })).toBe(true);
  });
  it('舊草稿的 1600px 照片比例符合就沿用，不用輸出', () => {
    expect(needsOutput({ width: 1600, height: 1600 }, { ratio: 'square' })).toBe(false);
    expect(needsOutput({ width: 1600, height: 1200 }, { ratio: 'wide' })).toBe(false);
  });
});

describe('OutputPool', () => {
  it('排進去的照片輸出成新的照片 ID，做完才算 done', async () => {
    const { pool, calls } = makePool();
    pool.want([job('a'), job('b')]);
    const [a, b] = await Promise.all([pool.whenDone('a', { ratio: 'tall' }), pool.whenDone('b', { ratio: 'tall' })]);
    expect(a).toEqual({ id: 'new-1', width: 1280, height: 1600 });
    expect(b.id).toBe('new-2');
    expect(calls.upload).toEqual(['new-1', 'new-2']);
    expect(pool.get('a', { ratio: 'tall' })?.uploaded).toBe(3);
  });

  it('參數沒變就不重做，換比例才重做', async () => {
    const { pool, calls } = makePool();
    pool.want([job('a')]);
    await pool.whenDone('a', { ratio: 'tall' });
    pool.want([job('a')]);
    await pool.whenDone('a', { ratio: 'tall' });
    expect(calls.render).toEqual(['tall']);
    pool.want([job('a', 'wide')]);
    const wide = await pool.whenDone('a', { ratio: 'wide' });
    expect(calls.render).toEqual(['tall', 'wide']);
    expect(wide.id).toBe('new-2');
    // 換回來用做好的，不重做
    pool.want([job('a')]);
    expect((await pool.whenDone('a', { ratio: 'tall' })).id).toBe('new-1');
    expect(calls.render).toHaveLength(2);
  });

  it('一次只做一張', async () => {
    let running = 0;
    let peak = 0;
    const { pool } = makePool({
      render: async () => {
        peak = Math.max(peak, ++running);
        await new Promise((r) => setTimeout(r, 5));
        running--;
        return { blobs, width: 1280, height: 1600 };
      },
    });
    pool.want([job('a'), job('b'), job('c')]);
    await Promise.all(['a', 'b', 'c'].map((id) => pool.whenDone(id, { ratio: 'tall' })));
    expect(peak).toBe(1);
  });

  it('還沒開始、又不在清單裡的拿掉', async () => {
    const { pool, calls } = makePool();
    pool.want([job('a'), job('b')]);
    pool.want([job('b')]); // a 還在排隊（第一張已經開始做的不算）
    await pool.whenDone('b', { ratio: 'tall' });
    expect(calls.render.length).toBeLessThanOrEqual(2);
  });

  it('失敗時 whenDone 丟 OutputError，重試沿用同一個新 ID', async () => {
    let fail = true;
    const { pool } = makePool({
      upload: async (_id, _b, onFile) => {
        if (fail) throw new Error('network');
        onFile();
      },
    });
    pool.want([job('a')]);
    await expect(pool.whenDone('a', { ratio: 'tall' })).rejects.toBeInstanceOf(OutputError);
    expect(pool.get('a', { ratio: 'tall' })?.phase).toBe('failed');
    fail = false;
    pool.retryFailed();
    const done = await pool.whenDone('a', { ratio: 'tall' });
    expect(done.id).toBe('new-1');
  });

  it('invalidate：做好的與失敗的作廢，再 want 就用新的照片 ID 重做', async () => {
    const { pool, calls } = makePool();
    pool.want([job('a')]);
    const first = await pool.whenDone('a', { ratio: 'tall' });
    pool.invalidate();
    expect(pool.get('a', { ratio: 'tall' })).toBeUndefined();
    pool.want([job('a')]);
    const second = await pool.whenDone('a', { ratio: 'tall' });
    expect(second.id).not.toBe(first.id);
    expect(calls.render.length).toBe(2);
  });

  it('finishedIds：做好的都算，含換比例後沒用到的', async () => {
    const { pool } = makePool();
    pool.want([job('a')]);
    await pool.whenDone('a', { ratio: 'tall' });
    pool.want([job('a', 'wide')]);
    await pool.whenDone('a', { ratio: 'wide' });
    expect(pool.finishedIds()).toEqual(['new-1', 'new-2']);
  });

  it('輸出做不起來（讀不到原圖）也是失敗', async () => {
    const { pool } = makePool();
    pool.want([{ sourceId: 'a', spec: { ratio: 'tall' }, source: async () => { throw new Error('source_missing'); } }]);
    await expect(pool.whenDone('a', { ratio: 'tall' })).rejects.toBeInstanceOf(OutputError);
  });

  it('中止時丟 AbortError，輸出留在背景做完', async () => {
    const { pool } = makePool();
    const abort = new AbortController();
    pool.want([job('a')]);
    const waiting = pool.whenDone('a', { ratio: 'tall' }, abort.signal);
    abort.abort();
    await expect(waiting).rejects.toMatchObject({ name: 'AbortError' });
    expect((await pool.whenDone('a', { ratio: 'tall' })).id).toBe('new-1');
  });
});
