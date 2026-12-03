// 系統分享選單（02 L）：呼叫手機原生分享，把邀請或一筆紀錄的連結傳到 LINE 等 App。
// 不支援 navigator.share（多數電腦瀏覽器）時退回複製到剪貼簿。
export type ShareResult = 'shared' | 'copied' | 'cancelled' | 'failed';

export const canNativeShare = () => typeof navigator !== 'undefined' && typeof navigator.share === 'function';

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

// text 已經包含連結（LINE 等 App 只收文字時也看得到）；使用者自己關掉選單算 cancelled
export async function shareOrCopy(text: string): Promise<ShareResult> {
  if (canNativeShare()) {
    try {
      await navigator.share({ text });
      return 'shared';
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return 'cancelled';
      // 其他錯誤（例如系統不給分享）退回複製
    }
  }
  return (await copyText(text)) ? 'copied' : 'failed';
}

// 一筆紀錄的連結：App 內的網址，朋友登入後看得到（對方要有看到這筆的權限；公開分享頁是階段四）
export const cookShareUrl = (origin: string, cookId: string) => `${origin}/cook/${cookId}`;
