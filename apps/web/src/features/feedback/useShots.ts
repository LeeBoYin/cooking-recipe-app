// 回報表單的截圖：選了就轉檔、上傳到 users/{自己}/{回報 ID}/{第幾張}.webp。
// 上傳過的檔案不能覆寫也不能刪，所以拿掉任何一張就換一個新的回報 ID、剩下的重傳；沒用到的檔案每週清掉。
import { newId } from '@zhusha/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import { feedbackShotPath, FEEDBACK_SHOTS_MAX, uploadFeedbackShot } from '../../data/feedback.ts';
import { preloadWebpEncoder } from '../../photos/encode.ts';
import { processScreenshot } from '../../photos/process.ts';

export interface Shot {
  key: string;
  preview: string;
  blob?: Blob;
  uploaded?: string; // 傳好的路徑
  failed?: string; // 傳失敗的路徑
}

export type ShotStatus = 'processing' | 'uploading' | 'ready' | 'failed';

export function useShots(userId: string | undefined, onError: (kind: 'process' | 'overflow') => void) {
  const [state, setState] = useState<{ feedbackId: string; shots: Shot[] }>(() => ({ feedbackId: newId(), shots: [] }));
  const { feedbackId, shots } = state;
  const inFlight = useRef(new Set<string>());
  const previews = useRef(new Set<string>());
  const errorRef = useRef(onError);
  errorRef.current = onError;

  useEffect(() => {
    void preloadWebpEncoder().catch(() => undefined);
    const urls = previews.current;
    return () => urls.forEach((u) => URL.revokeObjectURL(u));
  }, []);

  const pathOf = (index: number) => feedbackShotPath(userId ?? '', feedbackId, index + 1);
  const statusOf = (shot: Shot, index: number): ShotStatus => {
    if (!shot.blob) return 'processing';
    if (shot.uploaded === pathOf(index)) return 'ready';
    return shot.failed === pathOf(index) ? 'failed' : 'uploading';
  };

  const patch = useCallback((key: string, change: Partial<Shot>) => {
    setState((s) => ({ ...s, shots: s.shots.map((x) => (x.key === key ? { ...x, ...change } : x)) }));
  }, []);

  const remove = useCallback((key: string) => {
    setState((s) => {
      const gone = s.shots.find((x) => x.key === key);
      if (!gone) return s;
      URL.revokeObjectURL(gone.preview);
      previews.current.delete(gone.preview);
      return { feedbackId: newId(), shots: s.shots.filter((x) => x.key !== key) };
    });
  }, []);

  // 該傳的就傳：轉好檔、而且路徑上還沒有
  useEffect(() => {
    if (!userId) return;
    shots.forEach((shot, i) => {
      const path = feedbackShotPath(userId, feedbackId, i + 1);
      if (!shot.blob || shot.uploaded === path || shot.failed === path || inFlight.current.has(path)) return;
      inFlight.current.add(path);
      uploadFeedbackShot(path, shot.blob)
        .then(() => patch(shot.key, { uploaded: path }))
        .catch(() => patch(shot.key, { failed: path }))
        .finally(() => inFlight.current.delete(path));
    });
  }, [userId, feedbackId, shots, patch]);

  const add = (files: File[]) => {
    const room = FEEDBACK_SHOTS_MAX - shots.length;
    if (files.length > room) errorRef.current('overflow');
    const picked = files.slice(0, room).map((file) => {
      const preview = URL.createObjectURL(file);
      previews.current.add(preview);
      return { file, shot: { key: newId(), preview } };
    });
    setState((s) => ({ ...s, shots: [...s.shots, ...picked.map((p) => p.shot)].slice(0, FEEDBACK_SHOTS_MAX) }));
    // 一張一張轉，手機的記憶體才不會一次吃滿
    void (async () => {
      for (const { file, shot } of picked) {
        try {
          patch(shot.key, { blob: await processScreenshot(file) });
        } catch {
          remove(shot.key);
          errorRef.current('process');
        }
      }
    })();
  };

  return {
    feedbackId,
    shots,
    statuses: shots.map(statusOf),
    add,
    remove,
    retry: (key: string) => patch(key, { failed: undefined }),
  };
}
