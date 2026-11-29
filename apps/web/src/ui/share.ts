// 分享一段文字：開手機的分享選單（navigator.share）；不支援或開不起來就退回複製到剪貼簿。
// 要在點擊的事件裡直接呼叫（分享選單需要使用者的操作）。複製成功時由呼叫端提示。
export type ShareResult = 'shared' | 'copied' | 'cancelled' | 'failed';

export async function shareText(data: { title?: string; text: string }): Promise<ShareResult> {
  if (typeof navigator.share === 'function') {
    try {
      await navigator.share(data);
      return 'shared';
    } catch (e) {
      // 使用者自己關掉分享選單：什麼都不做
      if ((e as Error).name === 'AbortError') return 'cancelled';
    }
  }
  try {
    await navigator.clipboard.writeText(data.text);
    return 'copied';
  } catch {
    return 'failed';
  }
}
