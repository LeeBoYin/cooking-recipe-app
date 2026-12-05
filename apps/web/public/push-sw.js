// 推播（02 K）：由 Workbox 產生的 Service Worker 用 importScripts 載入。
// 推播的內容只有文案、暱稱與菜名（push 函式組好的），這裡直接顯示。
// 整句話在 title、body 是空的（舊版送的是 title「煮啥」＋ body，同一段程式也能顯示）；沒有 title 才用「煮啥」。
// iOS 規定每則推播都要顯示成通知，所以不判斷 App 是不是開著。
self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = {};
  }
  event.waitUntil(
    self.registration.showNotification(data.title || '煮啥', {
      body: data.body || '',
      tag: data.tag,
      icon: '/icon-v2-192.png',
      data: { url: typeof data.url === 'string' && data.url.startsWith('/') ? data.url : '/' },
    }),
  );
});

// 點了：已經開著 App 就叫到前面並前往該頁；沒開就開新視窗
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = new URL((event.notification.data && event.notification.data.url) || '/', self.location.origin).href;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const w of windows) {
        if (new URL(w.url).origin !== self.location.origin) continue;
        try {
          await w.focus();
          if ('navigate' in w) await w.navigate(target);
          return;
        } catch {
          /* 換下一個，最後開新視窗 */
        }
      }
      await self.clients.openWindow(target);
    })(),
  );
});
