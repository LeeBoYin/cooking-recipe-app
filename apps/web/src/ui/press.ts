// 按下的樣子（17 第七節〈按下的樣子〉）：手指按著可以點的東西時加上 data-pressed，樣式在 styles.css。
// 不用 CSS 的 :active：在會捲動的清單裡，手指一碰到就亮，滑動時會一路閃；短短點一下又可能完全沒亮。
// 這裡按下後等一下才亮；手指移動（要捲動了）或被瀏覽器接手就不亮；很快放開時補亮一下再淡回。
// data-press="none"＝不要按下的樣子：動態卡片的大區塊，慢慢滑時會閃。
export const PRESS_SHOW_MS = 80;
export const PRESS_FLASH_MS = 100;
export const PRESS_MOVE_PX = 8;

const PRESSABLE = 'button, a[href], summary, [role="button"], label:has(input[type="checkbox"], input[type="radio"])';

export function installPress(doc: Document = document): void {
  let el: Element | null = null;
  let shown = false;
  let startX = 0;
  let startY = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const show = () => {
    shown = true;
    el?.setAttribute('data-pressed', '');
  };
  const clear = () => {
    clearTimeout(timer);
    el?.removeAttribute('data-pressed');
    el = null;
    shown = false;
  };

  doc.addEventListener(
    'pointerdown',
    (e) => {
      clear();
      if (!e.isPrimary || e.button !== 0 || !(e.target instanceof Element)) return;
      const hit = e.target.closest(PRESSABLE);
      if (!hit || hit.matches(':disabled, [data-press="none"]')) return;
      el = hit;
      startX = e.clientX;
      startY = e.clientY;
      timer = setTimeout(show, PRESS_SHOW_MS);
    },
    { passive: true, capture: true },
  );
  doc.addEventListener(
    'pointermove',
    (e) => {
      if (el && Math.hypot(e.clientX - startX, e.clientY - startY) > PRESS_MOVE_PX) clear();
    },
    { passive: true, capture: true },
  );
  doc.addEventListener(
    'pointerup',
    () => {
      if (!el) return;
      if (shown) return clear();
      clearTimeout(timer);
      show();
      timer = setTimeout(clear, PRESS_FLASH_MS);
    },
    { passive: true, capture: true },
  );
  doc.addEventListener('pointercancel', clear, { passive: true, capture: true });
}
