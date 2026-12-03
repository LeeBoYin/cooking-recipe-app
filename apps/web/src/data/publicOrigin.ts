// 要給別人的網址（邀請、好友連結、分享的紀錄）的開頭：正式台是 https://tsu-siann.today，
// 測試站與部署預覽是 https://staging.tsu-siann.today（netlify.toml 設定）。沒設就用目前的網址。
// 登入後導回來的網址不要用這個：登入狀態存在目前網址的瀏覽器資料裡。
export function publicOrigin(): string {
  const configured = import.meta.env.VITE_PUBLIC_ORIGIN?.trim().replace(/\/+$/, '');
  return configured || window.location.origin;
}
