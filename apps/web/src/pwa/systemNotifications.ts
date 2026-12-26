// 打開通知中心時，關掉手機通知列裡煮啥的推播（02 K〈清掉通知列〉）。
// Android 的 App 圖示數字照通知列裡還有幾則算，只在 App 裡讀過不會消掉。

type Registrations = Pick<ServiceWorkerContainer, 'getRegistration'>;

/** 盡力而為：不支援或失敗就不理。用 getRegistration：沒有 Service Worker 時（開發伺服器）ready 不會完成 */
export async function clearSystemNotifications(
  container: Registrations | undefined = typeof navigator === 'undefined' ? undefined : navigator.serviceWorker,
): Promise<void> {
  try {
    const registration = await container?.getRegistration();
    const shown = (await registration?.getNotifications?.()) ?? [];
    for (const n of shown) n.close();
  } catch {
    /* 清不掉不影響看通知 */
  }
}
