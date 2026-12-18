import { useEffect, useRef, useState } from 'react';
import { dotIndexFromX } from './photoDots.ts';
import { vibrate } from './vibrate.ts';

// 照片輪播下面的小圓點（動態的紀錄卡與一筆紀錄頁共用，17 畫面 1、2）：一張照片一個點，目前這張是 ink。只有一張時不顯示。
// 給 onSelect 時圓點條可以操作（17〈照片圓點〉）：整條 44px 高的觸控範圍。
// 為了不在滑頁面時誤觸，按住圓點條要停留 HOLD_MS 才進入「切換模式」（淡底色膠囊＋目前的點放大＋震動一下），
// 之後左右拖，x 位置對應第幾張；停留前手指移動超過 MOVE_SLOP 就放棄，交給頁面捲動。
// 停留前就放開（沒移動）算單點，跳到被點的那個圓點。圓點條上的點擊不會傳給外面的連結（動態卡不會因此進紀錄頁）。
const HOLD_MS = 250;
const MOVE_SLOP = 8;

export function PhotoDots({
  count,
  index,
  onSelect,
  className = '',
}: {
  count: number;
  index: number;
  onSelect?: (index: number) => void;
  className?: string;
}) {
  const bar = useRef<HTMLSpanElement>(null);
  const row = useRef<HTMLSpanElement>(null);
  const last = useRef(-1);
  const timer = useRef<number | undefined>(undefined);
  const down = useRef<{ x: number; y: number; id: number } | null>(null);
  const activeRef = useRef(false);
  const lastX = useRef(0);
  const [active, setActive] = useState(false);

  const clearTimer = () => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
  };
  const reset = () => {
    clearTimer();
    down.current = null;
    activeRef.current = false;
    setActive(false);
  };
  useEffect(() => clearTimer, []);

  // 切換模式中擋掉頁面捲動（touch-action 在手勢中途改不了，要在 touchmove 上擋；要 non-passive）
  useEffect(() => {
    const el = bar.current;
    if (!el) return;
    const block = (e: TouchEvent) => {
      if (activeRef.current && e.cancelable) e.preventDefault();
    };
    el.addEventListener('touchmove', block, { passive: false });
    return () => el.removeEventListener('touchmove', block);
  }, [count]);

  if (count <= 1) return null;

  const pick = (x: number) => {
    const rect = row.current?.getBoundingClientRect();
    if (!rect || !onSelect) return;
    const i = dotIndexFromX(x, rect.left, rect.width, count);
    if (i === last.current) return;
    last.current = i;
    onSelect(i);
    vibrate(8);
  };

  const dots = (
    <span ref={row} className="relative flex">
      {onSelect && (
        // 切換模式的淡底色膠囊：絕對定位往四周多出一圈，不影響版面
        <span
          className={`pointer-events-none absolute -inset-x-2 -inset-y-1.5 rounded-full bg-ink/10 transition-opacity duration-150 ${active ? 'opacity-100' : 'opacity-0'}`}
        />
      )}
      {Array.from({ length: count }, (_, i) => (
        <span key={i} className="relative flex h-1.5 w-3 justify-center">
          <span
            className={`size-1.5 rounded-full transition-transform ${i === index ? 'bg-ink' : 'bg-line'} ${active && i === index ? 'scale-150' : ''}`}
          />
        </span>
      ))}
    </span>
  );

  if (!onSelect) {
    return (
      <span aria-hidden className={`flex justify-center ${className}`}>
        {dots}
      </span>
    );
  }
  return (
    <span
      ref={bar}
      aria-hidden
      // 視覺上圓點離照片 8px；觸控範圍往下延伸到 44px，後面的內容疊在上面，點得到它們
      // pan-y：還沒進切換模式前，從圓點條起手的上下滑照常捲頁面
      className={`-mb-[30px] flex h-11 select-none justify-center pt-2 ${className}`}
      style={{ touchAction: 'pan-y' }}
      onPointerDown={(e) => {
        if (down.current) return;
        const target = e.currentTarget;
        down.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
        last.current = index;
        lastX.current = e.clientX;
        timer.current = window.setTimeout(() => {
          timer.current = undefined;
          if (!down.current) return;
          activeRef.current = true;
          setActive(true);
          try {
            target.setPointerCapture(down.current.id);
          } catch {
            // 指標已經不存在就算了
          }
          vibrate(10);
          pick(lastX.current);
        }, HOLD_MS);
      }}
      onPointerMove={(e) => {
        const d = down.current;
        if (!d || e.pointerId !== d.id) return;
        lastX.current = e.clientX;
        if (activeRef.current) {
          pick(e.clientX);
        } else if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > MOVE_SLOP) {
          reset(); // 是在滑頁面，不是要切換照片
        }
      }}
      onPointerUp={(e) => {
        const d = down.current;
        if (!d || e.pointerId !== d.id) return;
        // 沒停留夠久、也沒移動：單點，跳到被點的圓點
        if (!activeRef.current) pick(e.clientX);
        reset();
      }}
      onPointerCancel={reset}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      {dots}
    </span>
  );
}
