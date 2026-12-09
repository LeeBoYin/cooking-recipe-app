import type { ImgHTMLAttributes } from 'react';
import { markImageSeen, seenImageAttrs } from './seenImage.ts';

// 照片網址的 <img>：這次開啟 App 載過的網址，換頁回來會立刻載入、同步解碼，第一格就有圖，不先空白一下。
// 預設第一次載入用 lazy（清單、照片牆）；一進畫面就要看到的（大圖、大頭貼）傳 lazy={false}。
type Props = Omit<ImgHTMLAttributes<HTMLImageElement>, 'loading' | 'decoding'> & { lazy?: boolean };

export function SeenImg({ lazy = true, src, onLoad, ...rest }: Props) {
  return (
    <img
      src={src}
      {...seenImageAttrs(src, lazy)}
      onLoad={(e) => {
        markImageSeen(src);
        onLoad?.(e);
      }}
      {...rest}
    />
  );
}
