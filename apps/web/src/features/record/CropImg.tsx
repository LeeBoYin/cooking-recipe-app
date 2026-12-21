import type { ImgHTMLAttributes } from 'react';
import type { PhotoEdit, PhotoRatio } from '../../data/cooks.ts';
import { normalizeCrop, viewRect } from '../../photos/photoEdit.ts';

// 畫出編輯後的樣子：把照片裡裁切的那一塊拉滿外面的框。外面的框要 relative overflow-hidden，而且是這篇的比例
// （viewAspect：外面的框是別的比例，例如方形的縮圖時，從裁好的樣子裡置中取一塊）。
// 照片的原始尺寸用 width、height（草稿最大 3200px），圖檔本身可以是 1080px 或更小的縮圖，比例一樣就對得上。
// 沒有裁切的位置就是置中，這時用一般的 object-cover 就好，不經過這裡
export function hasCropEdit(edit: PhotoEdit | null | undefined): boolean {
  return normalizeCrop(edit?.crop) !== undefined;
}

export function CropImg({
  src,
  width,
  height,
  ratio,
  edit,
  viewAspect,
  className = '',
  ...rest
}: {
  src: string;
  width: number;
  height: number;
  ratio: PhotoRatio;
  edit: PhotoEdit | null | undefined;
  viewAspect?: number;
} & Omit<ImgHTMLAttributes<HTMLImageElement>, 'src' | 'width' | 'height'>) {
  const rect = viewRect(width, height, ratio, edit?.crop, viewAspect);
  return (
    <img
      src={src}
      alt=""
      draggable={false}
      {...rest}
      className={`absolute max-w-none ${className}`}
      style={{
        left: `${(-rect.x / rect.width) * 100}%`,
        top: `${(-rect.y / rect.height) * 100}%`,
        width: `${(width / rect.width) * 100}%`,
        height: `${(height / rect.height) * 100}%`,
      }}
    />
  );
}
