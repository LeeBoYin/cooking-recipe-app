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

// 點了（02 K〈點推播〉）：App 開著時先傳訊息請它自己換頁（不重載、返回回得到原本那頁）並叫到前面；
// 約 1 秒沒回覆（舊版 App、還沒登入、沒在跑）才用 navigate() 換網址，最後才開新視窗。
// 後兩種等於重新打開 App，通知 ID 加在網址上（push=…），App 讀完就清掉，用來把那則通知標成已讀。
// 網址參數與訊息的格式要和 src/pwa/pushOpen.ts 一致（pushSw.test.ts 有比對）。
const REPLY_MS = 1000;
const wait = (ms) => new Promise((resolve) => setTimeout(() => resolve(false), ms));

// 回傳的 Promise 只在 App 回覆時才完成；等多久由呼叫的人決定
function askApp(client, message) {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => resolve(true);
    client.postMessage(message, [channel.port2]);
  });
}

self.addEventListener('notificationclick', (event) => {
  const { data, tag } = event.notification;
  event.notification.close();
  const target = new URL((data && data.url) || '/', self.location.origin);
  // 推播的 tag 就是通知 ID
  const id = tag || null;
  const message = { type: 'push-open', url: target.pathname + target.search + target.hash, id };
  const cold = new URL(target);
  if (id) cold.searchParams.set('push', id);

  event.waitUntil(
    (async () => {
      const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      // 最近用過的排在前面
      const windows = all.filter((w) => new URL(w.url).origin === self.location.origin);

      // 只問最近用過的那一個：一個一個問會等太久，之後系統就不讓開新視窗了
      const first = windows[0];
      if (first) {
        try {
          const reply = askApp(first, message);
          // 先叫到前面再開始等：手機上的 App 在背景時不會執行程式
          await Promise.race([first.focus().catch(() => undefined), reply, wait(REPLY_MS)]);
          if (await Promise.race([reply, wait(REPLY_MS)])) return;
        } catch {
          /* 傳不過去就走下面的做法 */
        }
      }
      for (const w of windows) {
        try {
          if (w !== first) await w.focus();
          if (!('navigate' in w)) continue;
          await w.navigate(cold.href);
          return;
        } catch {
          /* 換下一個，最後開新視窗 */
        }
      }
      await self.clients.openWindow(cold.href);
    })(),
  );
});
