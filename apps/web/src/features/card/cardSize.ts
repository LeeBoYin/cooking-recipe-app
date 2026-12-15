import type { CardSize } from './model.ts';

// 圖卡的尺寸記在手機。這個檔案很小，啟動檔也會用到（畫面的程式還在下載時，骨架要先照這個尺寸留位置）
export const SIZE_KEY = 'card.size';

export function readCardSize(): CardSize {
  return localStorage.getItem(SIZE_KEY) === 'story' ? 'story' : 'post';
}

// 預覽框的長寬比，要和 model.ts 的 CARD_PIXELS 一致（post 1080×1350、story 1080×1920）
export const CARD_RATIO: Record<CardSize, number> = { post: 1080 / 1350, story: 1080 / 1920 };
