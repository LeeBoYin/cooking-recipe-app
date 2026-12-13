// 分享做好的圖（02 L）：系統分享選單（傳 LINE、存到相簿都在裡面）；不能分享檔案的裝置改成下載。
// 要在點按鈕的當下呼叫（iPhone 的限制），所以圖要先做好。
export type ImageShareResult = 'shared' | 'cancelled' | 'downloaded';

export async function shareImage(blob: Blob, filename: string): Promise<ImageShareResult> {
  const file = new File([blob], filename, { type: blob.type });
  if (typeof navigator.share === 'function' && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return 'shared';
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return 'cancelled';
      // 系統不給分享：改下載
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  // 有些瀏覽器點完才開始讀，晚一點再收掉
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return 'downloaded';
}
