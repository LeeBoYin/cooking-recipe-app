import { t } from '../../i18n/index.ts';
import { Spinner } from '../../ui/Spinner.tsx';
import { Icon } from '../shell/Icon.tsx';
import type { PhotoStatus } from './usePhotos.ts';

// 沒好的照片蓋一層半透明底，好了淡出（17 第七節〈照片上傳中〉）。淡出後設成 invisible，轉圈不再佔效能
export const COVER_FADE = 'absolute inset-0 bg-scrim text-white transition-[opacity,visibility] duration-200 motion-reduce:transition-none';

// 縮圖上的狀態：處理中、上傳中轉圈，沒傳成功放重試圖示（重試的按鈕在大圖上）
export function ThumbStatus({ status }: { status: PhotoStatus }) {
  return (
    <span className={`pointer-events-none grid place-items-center ${COVER_FADE} ${status === 'ready' ? 'invisible opacity-0' : ''}`}>
      {status === 'failed' ? (
        <Icon name="retry" size={22} />
      ) : (
        status !== 'ready' && <Spinner className="size-5 border-2" />
      )}
      {status !== 'ready' && <span className="sr-only">{statusText(status)}</span>}
    </span>
  );
}

export function statusText(status: Exclude<PhotoStatus, 'ready'>): string {
  if (status === 'failed') return t('record.photos.failed');
  return status === 'processing' ? t('record.photos.processing') : t('record.photos.uploading');
}
