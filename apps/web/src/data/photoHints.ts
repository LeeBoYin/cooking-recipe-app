// 從動態點進一筆紀錄時，動態已經有的資料（菜名、照片路徑）先留著，一筆紀錄頁第一格就能畫出照片框，
// 不用等紀錄和照片的資料回來；動態的圖片載入後也記下長寬比，照片框一開始就留對比例。只在這次開啟 App 期間有效。
export interface PhotoHint {
  title: string;
  photos: { thumb_path: string; feed_path: string }[];
}

const hints = new Map<string, PhotoHint>();
const ratios = new Map<string, number>();

export function rememberPhotoHint(cookId: string, hint: PhotoHint): void {
  hints.set(cookId, hint);
}

export function getPhotoHint(cookId: string): PhotoHint | undefined {
  return hints.get(cookId);
}

export function rememberPhotoRatio(path: string, width: number, height: number): void {
  if (width > 0 && height > 0) ratios.set(path, width / height);
}

export function photoRatio(path: string): number | undefined {
  return ratios.get(path);
}

// 滿版照片框的長寬比：照第一張照片，限制在 4:5（最直）到 1.91:1（最橫）之間；超出的部分由 object-cover 置中裁掉（17 第七節）
export function photoFrameRatio(natural: number): number {
  return Math.min(Math.max(natural, 4 / 5), 1.91);
}
