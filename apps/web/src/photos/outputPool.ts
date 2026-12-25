// 背景輸出照片的排隊：進到寫內容就開始做，發佈與儲存時直接拿做好的，沒做好的等它（02 A〈發佈的等待〉）。
// 一次只做一張，手機不會一次吃太多記憶體。做好的用「照片 ID＋參數」記住，參數沒變就不重做；
// 離開發紀錄的畫面就整個丟掉（提早傳上去、後來沒用到的檔案在發佈成功後刪掉，沒發佈的交給每週的孤兒照片檔掃描）。
import { outputKey, type OutputSpec, type Rendered } from './output.ts';
import type { PhotoVariant } from './sizes.ts';

export type OutputPhase = 'queued' | 'rendering' | 'uploading' | 'done' | 'failed';

export interface OutputEntry {
  sourceId: string;
  key: string;
  // 輸出成的新照片 ID：重試沿用同一個，檔案覆寫
  newId: string;
  phase: OutputPhase;
  // 傳好幾個檔案（0–3）
  uploaded: number;
  result?: { id: string; width: number; height: number };
}

export interface OutputJob {
  sourceId: string;
  spec: OutputSpec;
  // 取得原本照片的檔案：本機有就直接給，已經在雲端的才下載
  source: () => Promise<Blob>;
}

export interface OutputDeps {
  render: (source: Blob, spec: OutputSpec) => Promise<Rendered>;
  upload: (newId: string, blobs: Record<PhotoVariant, Blob>, onFile: () => void) => Promise<void>;
  newId: () => string;
}

export class OutputError extends Error {
  constructor(readonly sourceId: string) {
    super('output_failed');
  }
}

export type OutputSnapshot = ReadonlyMap<string, OutputEntry>;

const entryKey = (sourceId: string, spec: OutputSpec) => `${sourceId}|${outputKey(spec)}`;

export class OutputPool {
  private entries = new Map<string, OutputEntry>();
  private jobs = new Map<string, OutputJob>();
  private snapshot: OutputSnapshot = new Map();
  private listeners = new Set<() => void>();
  private running = false;
  private disposed = false;

  constructor(private deps: OutputDeps) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  getSnapshot = (): OutputSnapshot => this.snapshot;

  private emit() {
    this.snapshot = new Map(this.entries);
    this.listeners.forEach((l) => l());
  }

  private update(key: string, change: Partial<OutputEntry>) {
    const old = this.entries.get(key);
    if (!old) return;
    this.entries.set(key, { ...old, ...change });
    this.emit();
  }

  get(sourceId: string, spec: OutputSpec): OutputEntry | undefined {
    return this.entries.get(entryKey(sourceId, spec));
  }

  // 現在要的輸出清單：新的排進隊伍，還沒開始、又不在清單裡的拿掉（已經做好的留著，換回來不用重做）。
  // 失敗的不自動重做，等 retryFailed
  want(jobs: OutputJob[]): void {
    if (this.disposed) return;
    const wanted = new Set<string>();
    for (const job of jobs) {
      const key = entryKey(job.sourceId, job.spec);
      wanted.add(key);
      this.jobs.set(key, job);
      if (!this.entries.has(key)) {
        this.entries.set(key, { sourceId: job.sourceId, key, newId: this.deps.newId(), phase: 'queued', uploaded: 0 });
      }
    }
    for (const [key, entry] of this.entries) {
      if (entry.phase === 'queued' && !wanted.has(key)) {
        this.entries.delete(key);
        this.jobs.delete(key);
      }
    }
    this.emit();
    void this.run();
  }

  retryFailed(): void {
    let any = false;
    for (const [key, entry] of this.entries) {
      if (entry.phase === 'failed' && this.jobs.has(key)) {
        this.entries.set(key, { ...entry, phase: 'queued', uploaded: 0 });
        any = true;
      }
    }
    if (!any) return;
    this.emit();
    void this.run();
  }

  // 伺服器說檔案不在了（photo_file_missing）、或照片還有沒套用的編輯：已經做好的輸出不能再信，整批丟掉，
  // 下次 want 會用新的照片 ID 重新輸出、重傳（失敗的也一起重來）。做到一半的不碰
  invalidate(): void {
    let any = false;
    for (const [key, entry] of this.entries) {
      if (entry.phase === 'done' || entry.phase === 'failed') {
        this.entries.delete(key);
        any = true;
      }
    }
    if (any) this.emit();
  }

  // 等某張照片的輸出做完。失敗丟 OutputError；signal 中止就丟 AbortError（輸出會留在背景做完，下次用得上）
  whenDone(sourceId: string, spec: OutputSpec, signal?: AbortSignal): Promise<{ id: string; width: number; height: number }> {
    const key = entryKey(sourceId, spec);
    return new Promise((resolve, reject) => {
      let off = () => {};
      const finish = (fn: () => void) => {
        off();
        signal?.removeEventListener('abort', onAbort);
        fn();
      };
      const onAbort = () => finish(() => reject(new DOMException('aborted', 'AbortError')));
      const check = () => {
        const entry = this.entries.get(key);
        if (entry?.phase === 'done' && entry.result) finish(() => resolve(entry.result as NonNullable<OutputEntry['result']>));
        else if (!entry || entry.phase === 'failed') finish(() => reject(new OutputError(sourceId)));
      };
      if (signal?.aborted) return onAbort();
      signal?.addEventListener('abort', onAbort);
      off = this.subscribe(check);
      check();
    });
  }

  // 傳過檔案的輸出（含改過參數、後來沒用到的）；還在做的不算
  finishedIds(): string[] {
    return [...this.entries.values()].filter((e) => e.phase === 'done' || e.phase === 'failed').map((e) => e.newId);
  }

  dispose(): void {
    this.disposed = true;
    this.listeners.clear();
  }

  private async run(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      for (;;) {
        if (this.disposed) return;
        const next = [...this.entries.values()].find((e) => e.phase === 'queued');
        const job = next && this.jobs.get(next.key);
        if (!next || !job) return;
        await this.runOne(next, job);
      }
    } finally {
      this.running = false;
    }
  }

  private async runOne(entry: OutputEntry, job: OutputJob): Promise<void> {
    const { key, newId } = entry;
    this.update(key, { phase: 'rendering', uploaded: 0 });
    try {
      const rendered = await this.deps.render(await job.source(), job.spec);
      this.update(key, { phase: 'uploading' });
      let uploaded = 0;
      await this.deps.upload(newId, rendered.blobs, () => this.update(key, { uploaded: ++uploaded }));
      this.update(key, { phase: 'done', uploaded: 3, result: { id: newId, width: rendered.width, height: rendered.height } });
    } catch {
      this.update(key, { phase: 'failed' });
    }
  }
}
