// `error` 產品事件（14）：只分 4 類，不記錯誤的內容、位置或代號。
// 詳細的錯誤紀錄仍走 errors.ts 的 reportError（`error_logs`），兩邊的分工見 14。
import type { TrackProps } from '@zhusha/core';
import { track } from './track.ts';

type ErrorKind = TrackProps<'error'>['kind'];

export function trackError(kind: ErrorKind): void {
  track('error', { kind });
}
