// iPhone 的 Safari 只在使用者點擊的當下對焦，才會跳出鍵盤；換頁後才出現的輸入框，用程式對焦只有游標、沒有鍵盤。
// 點擊的當下先對焦一個看不見的暫時輸入框，把鍵盤叫出來；換頁後真正的輸入框 focus() 時，鍵盤會留著。
// 焦點移走（或 1.5 秒內沒有人接手）就拿掉暫時的輸入框。只能在點擊的事件裡呼叫。
export function primeKeyboard(): void {
  const el = document.createElement('input');
  el.type = 'text';
  el.tabIndex = -1;
  el.setAttribute('aria-hidden', 'true');
  // 字級 16px：小於 16px 時 iPhone 對焦會自動放大畫面
  el.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;font-size:16px;pointer-events:none;';
  document.body.appendChild(el);
  const remove = () => el.remove();
  el.addEventListener('blur', remove, { once: true });
  window.setTimeout(remove, 1500);
  el.focus({ preventScroll: true });
}
