import { useEffect } from 'react';
import { flushPendingPhotos } from './uploadQueue.ts';

// 登入後放一個：打開 App 時續傳沒傳完的照片
export function PhotoSync() {
  useEffect(() => {
    void flushPendingPhotos();
  }, []);
  return null;
}
