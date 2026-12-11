// iPhone 的狀態列只有在畫面最上方的固定元素增減時才重新取色：換深淺色、或全螢幕的浮層拿掉之後，
// 狀態列會停在舊顏色或透出底下的內容。放一條和底色一樣的細條、再拿掉，讓它重取一次（畫面上看不出來）。
export function refreshStatusBar(): void {
  const el = document.createElement('div');
  el.setAttribute('aria-hidden', 'true');
  el.className = 'pointer-events-none fixed inset-x-0 top-0 z-[101] h-1.5 bg-bg';
  document.body.appendChild(el);
  window.setTimeout(() => el.remove(), 300);
}
