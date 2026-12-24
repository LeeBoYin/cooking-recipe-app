// 從公開分享頁按「已經有帳號？登入」：登入完（Google 會回到首頁）要回到那一頁。只記在這個分頁，關掉就沒了。
// 放在自己的檔案：App 啟動時就要用，不把公開分享的資料存取帶進啟動檔
const KEY = 'return-to-share';

export function rememberShareReturn(token: string): void {
  try {
    sessionStorage.setItem(KEY, token);
  } catch {
    // 存不了就停在首頁
  }
}

/** 取出並清掉；沒有回 null */
export function takeShareReturn(): string | null {
  try {
    const token = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
    return token && /^[A-Za-z0-9_-]+$/.test(token) ? token : null;
  } catch {
    return null;
  }
}
