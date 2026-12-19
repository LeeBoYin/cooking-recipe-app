import { useState } from 'react';
import { usePhotoUrls } from '../../data/hooks.ts';
import type { AvatarPhoto } from '../../data/photos.ts';
import { AvatarViewer } from '../../ui/AvatarViewer.tsx';

// 大頭貼放大：open 打開，viewer 放進畫面。沿用同一張 400px 的縮圖
export function useAvatarViewer(photo: AvatarPhoto | null | undefined, label: string) {
  const [shown, setShown] = useState(false);
  const urls = usePhotoUrls(photo ? [photo.thumb_path] : []);
  const url = photo ? urls.data?.[photo.thumb_path] : undefined;
  return {
    open: () => setShown(true),
    viewer: shown && url ? <AvatarViewer src={url} label={label} onClose={() => setShown(false)} /> : null,
  };
}
