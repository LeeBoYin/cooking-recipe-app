import { newId } from '@zhusha/core';
import type { NavigateFunction } from 'react-router';
import { openPhotoPicker, setPickedFiles } from './pickPhotos.ts';

// 開系統的照片選擇器、選好就開一筆新的草稿；取消落在 /record（5a-0）。
// 要在點擊的事件裡同步呼叫，iPhone 才肯開選擇器。`then` 在導向之前呼叫（例如關掉面板）。
export function startRecord(navigate: NavigateFunction, then?: () => void): void {
  openPhotoPicker(
    (files) => {
      setPickedFiles(files);
      then?.();
      void navigate(`/record/${newId()}`);
    },
    () => {
      then?.();
      void navigate('/record');
    },
  );
}
