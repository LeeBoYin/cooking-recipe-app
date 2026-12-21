// 輸出池在 App 裡實際用的：輸出照片、把三個檔案傳上去
import { newId } from '@zhusha/core';
import { currentUserId } from '../data/account.ts';
import { uploadFile, userPhotoPaths } from '../data/photos.ts';
import { trackError } from '../data/trackError.ts';
import { renderOutput } from './output.ts';
import type { OutputDeps } from './outputPool.ts';
import { withRetry } from './uploadQueue.ts';

export const appOutputDeps: OutputDeps = {
  render: renderOutput,
  newId,
  async upload(id, blobs, onFile) {
    const paths = userPhotoPaths(await currentUserId(), id);
    // 縮圖、動態圖、原圖：和傳原本照片的順序相同，原圖最後，傳到這裡就代表三個檔案都在
    for (const [path, blob] of [[paths.thumb, blobs.thumb], [paths.feed, blobs.feed], [paths.storage, blobs.original]] as const) {
      try {
        await withRetry(() => uploadFile(path, blob));
      } catch (e) {
        trackError('photo_upload');
        throw e;
      }
      onFile();
    }
  },
};
