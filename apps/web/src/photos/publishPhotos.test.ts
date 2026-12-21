import { describe, expect, it, vi } from 'vitest';
import { collectPhotos, PhotosNotReady, type CollectDeps, type PublishItem } from './publishPhotos.ts';
import { OutputPool } from './outputPool.ts';

const blobs = { original: new Blob(['o']), feed: new Blob(['f']), thumb: new Blob(['t']) };

function setup(items: PublishItem[], opts: { uploadFails?: Set<string>; renderFails?: boolean } = {}) {
  let n = 0;
  const pool = new OutputPool({
    newId: () => `new-${++n}`,
    render: async () => {
      if (opts.renderFails) throw new Error('boom');
      return { blobs, width: 1280, height: 1600 };
    },
    upload: async (_id, _b, onFile) => onFile(),
  });
  const deps: CollectDeps = {
    pool,
    waitProcessed: async (id) => {
      const item = items.find((p) => p.id === id);
      if (!item) throw new Error('gone');
      return item;
    },
    waitUploaded: async (id) => {
      if (opts.uploadFails?.has(id)) throw new Error('upload_failed');
    },
    job: (item, spec) => ({ sourceId: item.id, spec, source: async () => new Blob([item.id]) }),
    retryUploads: vi.fn(),
  };
  return { pool, deps };
}

const tallPhoto: PublishItem = { id: 'tall1', width: 1280, height: 1600, caption: '完成', takenAt: '2026-12-01T10:00:00Z' };
const widePhoto: PublishItem = { id: 'wide1', width: 1600, height: 1200 };

describe('collectPhotos', () => {
  it('直橫混選：比例不符的換成輸出好的新照片，符合的沿用，順序與標註照抄', async () => {
    const items = [widePhoto, tallPhoto, { ...widePhoto, id: 'wide2', caption: '備料' }];
    const { deps } = setup(items);
    const list = await collectPhotos(['wide1', 'tall1', 'wide2'], 'tall', deps, new AbortController().signal);
    expect(list.map((p) => p.id)).toEqual(['new-1', 'tall1', 'new-2']);
    expect(list[1]).toMatchObject({ caption: '完成', taken_at: '2026-12-01T10:00:00Z', width: 1280, height: 1600 });
    expect(list[2]?.caption).toBe('備料');
    // 清單裡每一張都符合 4:5
    for (const p of list) expect(Math.abs(p.width / p.height / 0.8 - 1)).toBeLessThanOrEqual(0.02);
  });

  it('新草稿的 3200px 照片：比例符合、沒編輯過也要輸出；舊草稿的 1600px 符合的沿用', async () => {
    const big: PublishItem = { id: 'big1', width: 2560, height: 3200 };
    const old: PublishItem = { id: 'old1', width: 1280, height: 1600 };
    const { deps } = setup([big, old]);
    const list = await collectPhotos(['big1', 'old1'], 'tall', deps, new AbortController().signal);
    expect(list.map((p) => p.id)).toEqual(['new-1', 'old1']);
    // 清單裡沒有任何一張長邊超過 1600px（資料庫會擋）
    for (const p of list) expect(Math.max(p.width, p.height)).toBeLessThanOrEqual(1600);
  });

  it('編輯已發佈的紀錄加新照片：新的 3200px 要輸出，原本已發佈的 1600px 照片沿用', async () => {
    const published: PublishItem = { id: 'pub1', width: 1600, height: 1200 };
    const added: PublishItem = { id: 'add1', width: 3200, height: 2400 };
    const { deps } = setup([published, added]);
    const list = await collectPhotos(['pub1', 'add1'], 'wide', deps, new AbortController().signal);
    expect(list.map((p) => p.id)).toEqual(['pub1', 'new-1']);
  });

  it('裁切過的照片：比例符合也要輸出（換新的照片 ID），沒裁切的沿用；各自的位置各自一個輸出', async () => {
    const edited: PublishItem = { id: 'e1', width: 1280, height: 1600, edit: { schemaVersion: 1, filter: 'original', strength: 50, crop: { cx: 0.3, cy: 0.5, zoom: 1.5 } } };
    const plain: PublishItem = { id: 'p1', width: 1280, height: 1600 };
    // 編輯過、後來又還原成置中：edit 是空的，不用輸出
    const reset: PublishItem = { id: 'r1', width: 1280, height: 1600, edit: { schemaVersion: 1, filter: 'original', strength: 50, crop: { cx: 0.5, cy: 0.5, zoom: 1 } } };
    const jobs: unknown[] = [];
    const { deps } = setup([edited, plain, reset]);
    const job = deps.job;
    deps.job = (item, spec) => {
      jobs.push([item.id, spec]);
      return job(item, spec);
    };
    const list = await collectPhotos(['e1', 'p1', 'r1'], 'tall', deps, new AbortController().signal);
    expect(list.map((p) => p.id)).toEqual(['new-1', 'p1', 'r1']);
    expect(jobs).toEqual([['e1', { ratio: 'tall', crop: { cx: 0.3, cy: 0.5, zoom: 1.5 } }]]);
  });

  it('沒選過比例（null）：照片不輸出，只等傳完', async () => {
    const { deps } = setup([widePhoto, tallPhoto]);
    const list = await collectPhotos(['wide1', 'tall1'], null, deps, new AbortController().signal);
    expect(list.map((p) => p.id)).toEqual(['wide1', 'tall1']);
    expect(list[0]).toMatchObject({ width: 1600, height: 1200 });
  });

  it('輸出失敗：丟 PhotosNotReady(output)，再做一次就好了', async () => {
    const { deps } = setup([widePhoto], { renderFails: true });
    await expect(collectPhotos(['wide1'], 'tall', deps, new AbortController().signal)).rejects.toMatchObject({ reason: 'output' });
  });

  it('原本的檔案傳不上去：丟 PhotosNotReady(upload)', async () => {
    const { deps } = setup([tallPhoto], { uploadFails: new Set(['tall1']) });
    const err = await collectPhotos(['tall1'], 'tall', deps, new AbortController().signal).catch((e) => e);
    expect(err).toBeInstanceOf(PhotosNotReady);
    expect(err.reason).toBe('upload');
  });

  it('照片被拿掉、轉不起來：丟 PhotosNotReady', async () => {
    const { deps } = setup([]);
    await expect(collectPhotos(['gone'], 'tall', deps, new AbortController().signal)).rejects.toBeInstanceOf(PhotosNotReady);
  });

  it('上次沒傳成功的先重傳、失敗的輸出先重排', async () => {
    const { deps } = setup([tallPhoto]);
    await collectPhotos(['tall1'], 'tall', deps, new AbortController().signal);
    expect(deps.retryUploads).toHaveBeenCalled();
  });

  it('中止時丟 AbortError，不是 PhotosNotReady', async () => {
    const { deps } = setup([widePhoto]);
    const abort = new AbortController();
    const p = collectPhotos(['wide1'], 'tall', deps, abort.signal);
    abort.abort();
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
  });
});
