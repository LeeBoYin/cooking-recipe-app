// 飄浮動畫（17〈按下去有反應〉）：按反應、按留言愛心「加上去」時，從那顆按鈕往上冒出一堆同款圖案。
// 粒子層直接掛在 body 上、依按鈕的位置定位，pointer-events: none，不擋點擊也不被卡片裁掉。
// 動畫全用 CSS（transform＋opacity），這裡只負責放粒子、時間到移除。

const PER_BURST = 14;
const MAX_ALIVE = 40;
let alive = 0;

function reducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

// glyph：要冒出來的字（emoji 或 ♥）；color：純文字圖案（♥）才需要上色
export function floatBurst(anchor: Element | null, glyph: string, color?: string): void {
  if (!anchor || reducedMotion() || document.visibilityState !== 'visible') return;
  const room = MAX_ALIVE - alive;
  if (room <= 0) return;
  const count = Math.min(PER_BURST + Math.floor(Math.random() * 3), room);
  const rect = anchor.getBoundingClientRect();
  const layer = document.createElement('div');
  layer.setAttribute('aria-hidden', 'true');
  layer.className = 'float-burst-layer';
  layer.style.left = `${rect.left + rect.width / 2}px`;
  layer.style.top = `${rect.top + rect.height / 2}px`;
  let remaining = count;
  alive += count;
  for (let i = 0; i < count; i++) {
    const p = document.createElement('span');
    p.className = 'float-burst-particle';
    p.textContent = glyph;
    if (color) p.style.color = color;
    const rise = 70 + Math.random() * 90;
    p.style.setProperty('--fb-x', `${(Math.random() - 0.5) * 70}px`);
    p.style.setProperty('--fb-y', `${-rise}px`);
    p.style.setProperty('--fb-r', `${(Math.random() - 0.5) * 70}deg`);
    p.style.setProperty('--fb-s', `${0.7 + Math.random() * 0.7}`);
    p.style.animationDuration = `${0.9 + Math.random() * 0.5}s`;
    p.style.animationDelay = `${Math.random() * 0.25}s`;
    p.addEventListener('animationend', () => {
      p.remove();
      alive -= 1;
      if (--remaining === 0) layer.remove();
    });
    layer.appendChild(p);
  }
  document.body.appendChild(layer);
}
