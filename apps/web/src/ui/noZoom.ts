// 整個 App 不能放大（像原生 App）。
// Android Chrome 看 index.html 的 viewport（user-scalable=no）；iPhone Safari 不理會，要擋 WebKit 的手勢事件。
// 加到主畫面的 PWA 也有效。不在整頁的 touchmove 擋雙指：會讓每次捲動都等 JS。
export function installNoZoom() {
  const stop = (e: Event) => e.preventDefault();
  document.addEventListener('gesturestart', stop);
  document.addEventListener('gesturechange', stop);
}
