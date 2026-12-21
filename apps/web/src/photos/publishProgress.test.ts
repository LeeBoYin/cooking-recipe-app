import { describe, expect, it } from 'vitest';
import type { OutputEntry } from './outputPool.ts';
import { monotonic, publishProgress } from './publishProgress.ts';

const entry = (phase: OutputEntry['phase'], uploaded = 0): OutputEntry => ({ sourceId: 'x', key: 'k', newId: 'n', phase, uploaded });

describe('publishProgress', () => {
  it('要輸出的 4 步、不用輸出的 3 步，已經好的先算進去', () => {
    const p = publishProgress({
      items: [
        { id: 'a', output: true },
        { id: 'b', output: false },
        { id: 'c', output: true },
      ],
      entryOf: (id) => (id === 'a' ? entry('done') : id === 'c' ? entry('uploading', 2) : undefined),
      uploaded: (id) => id === 'b',
      uploadedFiles: () => 0,
    });
    expect(p).toEqual({ photosDone: 2, photos: 3, steps: 4 + 3 + 3, total: 11 });
  });

  it('輸出還沒開始是 0 步，輸出中也還沒算一步', () => {
    const p = publishProgress({
      items: [{ id: 'a', output: true }],
      entryOf: () => entry('rendering'),
      uploaded: () => false,
      uploadedFiles: () => 0,
    });
    expect(p.steps).toBe(0);
    expect(p.total).toBe(4);
  });

  it('不用輸出的照片照三個檔案傳了幾個算', () => {
    const p = publishProgress({
      items: [{ id: 'a', output: false }],
      entryOf: () => undefined,
      uploaded: () => false,
      uploadedFiles: () => 2,
    });
    expect(p).toMatchObject({ steps: 2, total: 3, photosDone: 0 });
  });
});

describe('monotonic', () => {
  it('只往前、不倒退', () => {
    expect(monotonic(0.5, 0.3)).toBe(0.5);
    expect(monotonic(0.5, 0.8)).toBe(0.8);
  });
});
