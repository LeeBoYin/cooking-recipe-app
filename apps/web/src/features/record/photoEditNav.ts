// 編輯照片的全螢幕畫面推一筆同一頁的瀏覽紀錄，讓手機的返回等於「取消」。
// 這一筆的 state 帶這個記號；頁面上「換網址就關掉」的邏輯（例如編輯紀錄）要認得它，推上去與退回來都不算離開。
export const PHOTO_EDIT_MARK = 'photoEdit';

export const isPhotoEditEntry = (state: unknown): boolean =>
  typeof state === 'object' && state !== null && (state as Record<string, unknown>)[PHOTO_EDIT_MARK] === true;
